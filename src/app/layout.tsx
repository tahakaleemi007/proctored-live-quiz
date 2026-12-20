import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ProctorLive | Real-Time Proctored Quiz Platform",
  description:
    "Synchronized multi-participant proctored quiz platform with server-side grading, server-controlled timers, and live host monitoring.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased transition-colors duration-200 dark:bg-slate-950 dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}
