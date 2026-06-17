// src/pages/AboutUs.tsx
import { useEffect, useState } from 'react';
import Layout from '@/components/Layout';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { BookOpenCheck, Bot, ShieldCheck, MessageSquare, ArrowRight } from 'lucide-react';

interface AboutContent {
  founder_name: string;
  founder_title: string;
  founder_photo_url: string | null;
  founder_story: string;
}

function initials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase())
    .join('');
}

export default function AboutUs() {
  const [content, setContent] = useState<AboutContent | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase
      .from('about_page_content')
      .select('founder_name, founder_title, founder_photo_url, founder_story')
      .eq('id', 'main')
      .single()
      .then(({ data }) => {
        if (data) setContent(data as AboutContent);
        setLoading(false);
      });
  }, []);

  if (loading) {
    return (
      <Layout>
        <div className="max-w-4xl mx-auto px-4 py-12">
          <p className="text-sm text-muted-foreground animate-pulse">Loading…</p>
        </div>
      </Layout>
    );
  }

  // Edited from the admin dashboard → "About Page" tab. Falls back to
  // generic placeholders if the row is ever missing, so the page never breaks.
  const founderName = content?.founder_name || 'Your Name Here';
  const founderTitle = content?.founder_title || 'Cybersecurity Student, UNIPORT';
  const founderPhoto = content?.founder_photo_url || '';
  const founderStory = content?.founder_story || "This story hasn't been written yet.";
  const storyParagraphs = founderStory.trim().split('\n').filter(Boolean);

  return (
    <Layout>
      <div className="max-w-4xl mx-auto px-4 py-12 md:py-16">

        {/* ── Hero ───────────────────────────────────────────────────────── */}
        <section className="relative overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-secondary/60 via-secondary/20 to-transparent p-6 sm:p-10 mb-12">
          <div
            className="absolute -top-24 -right-24 h-72 w-72 rounded-full opacity-20 pointer-events-none"
            style={{ background: 'radial-gradient(circle, hsl(var(--cyan)) 0%, transparent 70%)' }}
          />
          <div className="relative flex flex-col sm:flex-row items-center sm:items-start gap-8 sm:gap-10">
            {/* Big photo */}
            <div className="flex-shrink-0">
              {founderPhoto ? (
                <img
                  src={founderPhoto}
                  alt={founderName}
                  className="h-48 w-48 sm:h-60 sm:w-60 rounded-2xl object-cover border-2 shadow-xl"
                  style={{ borderColor: 'hsl(var(--gold) / 0.4)' }}
                />
              ) : (
                <div
                  className="h-48 w-48 sm:h-60 sm:w-60 rounded-2xl flex items-center justify-center font-bold text-6xl border-2 shadow-xl"
                  style={{
                    background: 'hsl(var(--gold) / 0.12)',
                    color: 'hsl(var(--gold))',
                    borderColor: 'hsl(var(--gold) / 0.35)',
                  }}
                >
                  {initials(founderName)}
                </div>
              )}
            </div>

            {/* Name / title / tagline */}
            <div className="text-center sm:text-left">
              <p
                className="text-xs font-semibold uppercase tracking-[0.15em] mb-3"
                style={{ color: 'hsl(var(--cyan))' }}
              >
                About CyberWiki
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold text-foreground mb-2 leading-tight">
                {founderName}
              </h1>
              <p className="text-sm sm:text-base text-muted-foreground mb-5">{founderTitle}</p>
              <p className="text-sm text-muted-foreground leading-relaxed max-w-md">
                Built by a UNIPORT Cybersecurity student, for UNIPORT Cybersecurity students.
              </p>
            </div>
          </div>
        </section>

        {/* ── Why I built this ──────────────────────────────────────────── */}
        <section className="mb-12">
          <h2 className="text-xl font-bold text-foreground mb-4">Why I Built This</h2>
          <div className="space-y-4 text-sm sm:text-base text-muted-foreground leading-relaxed">
            {storyParagraphs.map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>
        </section>

        {/* ── How it works — feature grid ───────────────────────────────── */}
        <section className="mb-12">
          <h2 className="text-xl font-bold text-foreground mb-5">How CyberWiki Works</h2>
          <div className="grid sm:grid-cols-3 gap-4">
            <FeatureCard
              icon={<BookOpenCheck className="h-5 w-5" />}
              title="Reviewed contributions"
              description="Study notes are built from real student contributions — class notes, past questions, topic write-ups — and every one is reviewed by a real person before it's published."
            />
            <FeatureCard
              icon={<Bot className="h-5 w-5" />}
              title="AI tutors, grounded in your notes"
              description="The Course Tutor and Career Path Tutor run on Google's Gemini models, grounded in your course's actual study notes rather than general knowledge alone."
            />
            <FeatureCard
              icon={<ShieldCheck className="h-5 w-5" />}
              title="Independent, student-run"
              description="CyberWiki is an independent project — not officially operated by or affiliated with the University of Port Harcourt. AI can make mistakes; treat it as a study aid alongside your lecturers."
            />
          </div>
        </section>

        {/* ── Get in touch ───────────────────────────────────────────────── */}
        <section className="mb-12">
          <div className="card-cyber p-6 sm:p-8 flex flex-col sm:flex-row items-center sm:items-center justify-between gap-5">
            <div className="flex items-start gap-3 text-center sm:text-left">
              <MessageSquare className="h-5 w-5 mt-0.5 flex-shrink-0" style={{ color: 'hsl(var(--cyan))' }} />
              <div>
                <h3 className="text-base font-semibold text-foreground mb-1">Get In Touch</h3>
                <p className="text-sm text-muted-foreground">
                  Found a bug, have a feature idea, or something didn't work the way you expected?
                  The issues page goes straight to the admin — it's the fastest way to reach me.
                </p>
              </div>
            </div>
            <Link
              to="/issues"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium border flex-shrink-0 transition-colors whitespace-nowrap"
              style={{ borderColor: 'hsl(var(--cyan) / 0.4)', color: 'hsl(var(--cyan))', background: 'hsl(var(--cyan) / 0.08)' }}
            >
              Report an issue <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>

        <p className="text-xs text-muted-foreground pt-6 border-t border-border text-center sm:text-left">
          See also:{' '}
          <Link to="/terms" className="hover:underline" style={{ color: 'hsl(var(--cyan))' }}>
            Terms of Service
          </Link>{' '}
          •{' '}
          <Link to="/privacy" className="hover:underline" style={{ color: 'hsl(var(--cyan))' }}>
            Privacy Policy
          </Link>
        </p>
      </div>
    </Layout>
  );
}

function FeatureCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="card-cyber p-5 h-full">
      <div
        className="h-9 w-9 rounded-lg flex items-center justify-center mb-3"
        style={{ background: 'hsl(var(--gold) / 0.12)', color: 'hsl(var(--gold))' }}
      >
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-foreground mb-1.5">{title}</h3>
      <p className="text-xs text-muted-foreground leading-relaxed">{description}</p>
    </div>
  );
}
