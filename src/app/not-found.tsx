import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-4 text-center dark:bg-slate-950">
      <h1 className="text-3xl font-extrabold">404 — Page Not Found</h1>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
        The quiz room or page you requested does not exist.
      </p>
      <Link
        href="/"
        className="mt-5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
      >
        Return Home
      </Link>
    </div>
  );
}
