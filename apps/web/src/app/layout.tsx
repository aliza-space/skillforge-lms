import type { Metadata } from 'next';
import React from 'react';
import { AuthProvider } from '@/components/AuthProvider';
import { Navbar } from '@/components/Navbar';
import './globals.css';

export const metadata: Metadata = {
  title: 'SkillForge LMS — Online Learning & Course Recommendation Platform',
  description:
    'Discover courses with Meilisearch, personalized hybrid recommendations, skill-gap analysis, quizzes, and learning analytics.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-sky-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-slate-950"
        >
          Skip to main content
        </a>
        <AuthProvider>
          <div className="flex min-h-screen flex-col">
            <Navbar />
            <main id="main-content" className="flex-1">
              {children}
            </main>
            <footer className="border-t border-slate-800/80 bg-slate-950 py-6 text-center text-xs text-slate-500">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                SkillForge LMS · Next.js BFF + NestJS API + Meilisearch + FastAPI Hybrid Recommender
              </div>
            </footer>
          </div>
        </AuthProvider>
      </body>
    </html>
  );
}
