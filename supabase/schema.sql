-- Proctored Live Quiz Platform - Supabase Postgres Schema
-- Run this in Supabase Dashboard -> SQL Editor -> New Query

create extension if not exists pgcrypto;

-- 1. Quizzes
create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 200),
  description text,
  per_question_seconds integer not null default 30 check (per_question_seconds between 5 and 600),
  total_duration_seconds integer not null default 600 check (total_duration_seconds between 30 and 14400),
  allow_webcam_proctoring boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2. Questions (correct_option is strictly server-side; never exposed via anon API)
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  position integer not null check (position >= 0),
  prompt text not null check (char_length(trim(prompt)) >= 1),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 6),
  correct_option integer not null check (correct_option >= 0),
  points integer not null default 10 check (points between 1 and 1000),
  created_at timestamptz not null default now(),
  unique (quiz_id, position)
);

-- 3. Sessions (Rooms)
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  room_code char(6) not null unique check (room_code ~ '^[0-9]{6}$'),
  host_token_hash text not null,
  status text not null default 'waiting' check (status in ('waiting', 'countdown', 'active', 'paused', 'finished')),
  max_participants integer not null default 30 check (max_participants between 1 and 30),
  countdown_ends_at timestamptz,
  started_at timestamptz,
  ends_at timestamptz,
  paused_at timestamptz,
  total_paused_ms bigint not null default 0,
  extra_seconds integer not null default 0,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

-- 4. Participants (max 30 per session, unique normalized_name per session)
create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 60),
  normalized_name text not null,
  token_hash text not null,
  ip_address text not null default 'unknown',
  user_agent text,
  status text not null default 'waiting' check (status in ('waiting', 'active', 'finished', 'flagged', 'auto_submitted', 'kicked')),
  current_question_index integer not null default 0 check (current_question_index >= 0),
  question_started_at timestamptz,
  question_deadline_at timestamptz,
  violation_count integer not null default 0 check (violation_count >= 0),
  score integer not null default 0,
  correct_count integer not null default 0 check (correct_count >= 0),
  duplicate_flag boolean not null default false,
  duplicate_reason text,
  webcam_consented boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (session_id, normalized_name)
);

-- 5. Answers (server-graded, one answer per participant per question)
create table if not exists public.answers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  question_order_index integer not null check (question_order_index >= 0),
  selected_shuffled_index integer,
  selected_original_index integer,
  is_correct boolean not null default false,
  points_awarded integer not null default 0,
  timed_out boolean not null default false,
  answered_at timestamptz not null default now(),
  unique (participant_id, question_id)
);

-- 6. Violations (proctoring event log with server timestamps)
create table if not exists public.violations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  violation_type text not null check (
    violation_type in (
      'fullscreen_exit',
      'tab_switch',
      'window_blur',
      'devtools_shortcut',
      'duplicate_tab',
      'duplicate_login_attempt',
      'other'
    )
  ),
  details text,
  strike_number integer not null check (strike_number >= 1),
  occurred_at timestamptz not null default now()
);

-- 7. Optional Webcam Snapshots (with explicit participant consent)
create table if not exists public.webcam_snapshots (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete cascade,
  image_data text not null check (char_length(image_data) <= 250000),
  captured_at timestamptz not null default now()
);

-- Indexes for fast queries & leaderboard sorting
create index if not exists idx_questions_quiz_pos on public.questions (quiz_id, position);
create index if not exists idx_sessions_room_code on public.sessions (room_code);
create index if not exists idx_participants_session_score on public.participants (session_id, score desc, finished_at asc);
create index if not exists idx_participants_session_ip on public.participants (session_id, ip_address);
create index if not exists idx_participants_token_hash on public.participants (token_hash);
create index if not exists idx_answers_participant on public.answers (participant_id, question_order_index);
create index if not exists idx_answers_session on public.answers (session_id);
create index if not exists idx_violations_participant on public.violations (participant_id, occurred_at desc);
create index if not exists idx_violations_session on public.violations (session_id, occurred_at desc);
create index if not exists idx_snapshots_participant on public.webcam_snapshots (participant_id, captured_at desc);

-- Enable Row Level Security on all public tables.
-- All database reads/writes execute through Next.js server routes with service_role.
-- Keeping zero permissive policies for anon/authenticated prevents direct REST API leaks of answers or tokens.
alter table public.quizzes enable row level security;
alter table public.questions enable row level security;
alter table public.sessions enable row level security;
alter table public.participants enable row level security;
alter table public.answers enable row level security;
alter table public.violations enable row level security;
alter table public.webcam_snapshots enable row level security;

revoke all on table public.quizzes from anon, authenticated;
revoke all on table public.questions from anon, authenticated;
revoke all on table public.sessions from anon, authenticated;
revoke all on table public.participants from anon, authenticated;
revoke all on table public.answers from anon, authenticated;
revoke all on table public.violations from anon, authenticated;
revoke all on table public.webcam_snapshots from anon, authenticated;

-- Atomic RPC to join a session while strictly enforcing max 30 participants and duplicate detection
create or replace function public.join_participant_atomic(
  p_session_id uuid,
  p_display_name text,
  p_normalized_name text,
  p_token_hash text,
  p_ip_address text,
  p_user_agent text,
  p_webcam_consented boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_session public.sessions%rowtype;
  v_count integer;
  v_same_ip_names text;
  v_dup_flag boolean := false;
  v_dup_reason text := null;
  v_participant public.participants%rowtype;
begin
  -- Serialize joins per session to guarantee max_participants cap under concurrency
  perform pg_advisory_xact_lock(hashtext(p_session_id::text));

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    return jsonb_build_object('error', 'SESSION_NOT_FOUND');
  end if;

  if v_session.status not in ('waiting', 'countdown', 'active', 'paused') then
    return jsonb_build_object('error', 'SESSION_FINISHED');
  end if;

  if exists (
    select 1 from public.participants
    where session_id = p_session_id and normalized_name = p_normalized_name
  ) then
    return jsonb_build_object('error', 'DUPLICATE_NAME');
  end if;

  select count(*) into v_count
  from public.participants
  where session_id = p_session_id and status <> 'kicked';

  if v_count >= v_session.max_participants then
    return jsonb_build_object('error', 'ROOM_FULL');
  end if;

  if p_ip_address is not null and p_ip_address <> 'unknown' then
    select string_agg(display_name, ', ')
    into v_same_ip_names
    from public.participants
    where session_id = p_session_id
      and ip_address = p_ip_address
      and status <> 'kicked';

    if v_same_ip_names is not null then
      v_dup_flag := true;
      v_dup_reason := 'Same IP address as: ' || v_same_ip_names;
      update public.participants
      set duplicate_flag = true,
          duplicate_reason = coalesce(duplicate_reason || '; ', '') || 'Same IP address as: ' || p_display_name,
          status = case when status = 'active' then 'flagged' else status end
      where session_id = p_session_id
        and ip_address = p_ip_address
        and status <> 'kicked';
    end if;
  end if;

  insert into public.participants (
    session_id,
    display_name,
    normalized_name,
    token_hash,
    ip_address,
    user_agent,
    status,
    duplicate_flag,
    duplicate_reason,
    webcam_consented
  )
  values (
    p_session_id,
    p_display_name,
    p_normalized_name,
    p_token_hash,
    coalesce(p_ip_address, 'unknown'),
    p_user_agent,
    case when v_dup_flag and v_session.status in ('active', 'countdown') then 'flagged' else 'waiting' end,
    v_dup_flag,
    v_dup_reason,
    p_webcam_consented
  )
  returning * into v_participant;

  return jsonb_build_object(
    'participant', to_jsonb(v_participant),
    'duplicate_flag', v_dup_flag,
    'duplicate_reason', v_dup_reason
  );
end;
$$;

revoke all on function public.join_participant_atomic(uuid, text, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.join_participant_atomic(uuid, text, text, text, text, text, boolean) to service_role;

-- Atomic RPC to record a violation strike and auto-submit on strike >= 3
create or replace function public.record_violation_atomic(
  p_participant_id uuid,
  p_violation_type text,
  p_details text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_participant public.participants%rowtype;
  v_new_count integer;
  v_new_status text;
  v_finished_at timestamptz;
  v_violation public.violations%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext(p_participant_id::text));

  select * into v_participant from public.participants where id = p_participant_id;
  if not found then
    return jsonb_build_object('error', 'PARTICIPANT_NOT_FOUND');
  end if;

  if v_participant.status in ('finished', 'auto_submitted', 'kicked') then
    return jsonb_build_object(
      'already_locked', true,
      'status', v_participant.status,
      'violation_count', v_participant.violation_count,
      'score', v_participant.score
    );
  end if;

  v_new_count := v_participant.violation_count + 1;
  if v_new_count >= 3 then
    v_new_status := 'auto_submitted';
    v_finished_at := now();
  else
    v_new_status := 'flagged';
    v_finished_at := null;
  end if;

  insert into public.violations (
    session_id,
    participant_id,
    violation_type,
    details,
    strike_number
  )
  values (
    v_participant.session_id,
    v_participant.id,
    p_violation_type,
    p_details,
    v_new_count
  )
  returning * into v_violation;

  update public.participants
  set violation_count = v_new_count,
      status = v_new_status,
      finished_at = coalesce(v_finished_at, finished_at),
      last_seen_at = now()
  where id = p_participant_id
  returning * into v_participant;

  return jsonb_build_object(
    'already_locked', false,
    'violation_count', v_new_count,
    'status', v_new_status,
    'action', case when v_new_count >= 3 then 'locked' else 'warn' end,
    'violation', to_jsonb(v_violation),
    'score', v_participant.score
  );
end;
$$;

revoke all on function public.record_violation_atomic(uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_violation_atomic(uuid, text, text) to service_role;
