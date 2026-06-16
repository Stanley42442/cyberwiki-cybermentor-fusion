// src/pages/AboutUs.tsx
import { useEffect, useState } from 'react';
import Layout from '@/components/Layout';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';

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
        <div className="max-w-3xl mx-auto px-4 py-12">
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
  const founderStory = content?.founder_story || 'This story hasn\'t been written yet.';

  return (
    <Layout>
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-10">
        <div>
          <h1 className="text-2xl font-semibold text-foreground mb-1">About CyberWiki</h1>
          <p className="text-sm text-muted-foreground">
            Built by a UNIPORT Cybersecurity student, for UNIPORT Cybersecurity students.
          </p>
        </div>

        {/* Founder card */}
        <section className="flex items-start gap-4 p-4 rounded-xl border border-border bg-secondary/30">
          {founderPhoto ? (
            <img
              src={founderPhoto}
              alt={founderName}
              className="h-16 w-16 rounded-full object-cover border border-border flex-shrink-0"
            />
          ) : (
            <div className="h-16 w-16 rounded-full bg-[hsl(var(--gold)/0.15)] text-[hsl(var(--gold))] flex items-center justify-center font-semibold text-lg flex-shrink-0">
              {initials(founderName)}
            </div>
          )}
          <div>
            <p className="text-base font-semibold text-foreground">{founderName}</p>
            <p className="text-xs text-muted-foreground">{founderTitle}</p>
          </div>
        </section>

        <Section title="Why I Built This">
          {founderStory
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((para, i) => (
              <p key={i}>{para}</p>
            ))}
        </Section>

        <Section title="How CyberWiki Works">
          <p>
            Study notes on this platform are built from real contributions submitted by students
            in the Cybersecurity department — class notes, past questions, and topic write-ups.
            Every contribution is reviewed before it's published, so what you're reading has been
            checked by a real person, not just generated and posted automatically.
          </p>
          <p>
            The Course Tutor and Career Path Tutor are AI-powered, built on Google's Gemini models.
            They're grounded in the actual study notes for your course rather than answering from
            general knowledge alone, so the explanations stay tied to what's actually been taught.
            AI can still make mistakes — treat it as a study aid alongside your lecturers and
            textbooks, not a replacement for them.
          </p>
          <p>
            CyberWiki is an independent, student-run project. It is not officially operated by or
            affiliated with the University of Port Harcourt.
          </p>
        </Section>

        <Section title="Get In Touch">
          <p>
            Found a bug, have a feature idea, or just want to say something didn't work the way you
            expected? Use the{' '}
            <Link to="/issues" className="text-[hsl(var(--cyan))] hover:underline">
              issues page
            </Link>{' '}
            — it goes straight to the admin and is the fastest way to reach me.
          </p>
        </Section>

        <p className="text-xs text-muted-foreground pt-4 border-t border-border">
          See also:{' '}
          <Link to="/terms" className="text-[hsl(var(--cyan))] hover:underline">
            Terms of Service
          </Link>{' '}
          •{' '}
          <Link to="/privacy" className="text-[hsl(var(--cyan))] hover:underline">
            Privacy Policy
          </Link>
        </p>
      </div>
    </Layout>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <div className="text-sm text-muted-foreground leading-relaxed space-y-2">{children}</div>
    </section>
  );
}
