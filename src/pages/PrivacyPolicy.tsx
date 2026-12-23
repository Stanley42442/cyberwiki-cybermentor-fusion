// src/pages/PrivacyPolicy.tsx
import Layout from '@/components/Layout';
import { Link } from 'react-router-dom';

export default function PrivacyPolicy() {
  return (
    <Layout>
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-8">
        <div>
          <h1 className="text-2xl font-semibold text-foreground mb-1">Privacy Policy</h1>
          <p className="text-xs text-muted-foreground">Last updated: June 2026</p>
        </div>

        <p className="text-sm text-muted-foreground leading-relaxed">
          This Privacy Policy explains what personal data CyberWiki collects, why it is collected,
          how it is used, and your rights under Nigeria's National Data Protection Regulation (NDPR)
          and applicable law. By using this platform, you consent to the practices described here.
        </p>

        <Section title="1. Data We Collect">
          <p><span className="text-foreground font-medium">Account data:</span> your UNIPORT matric number, name, year level, and personal email address (optional, required for payment).</p>
          <p><span className="text-foreground font-medium">Uploaded content:</span> documents, PDFs, and notes you submit as contributions or for AI study note generation.</p>
          <p><span className="text-foreground font-medium">AI interaction data:</span> messages you send to the Course Tutor and Career Tutor. These are processed by third-party AI providers to generate responses. When full tutor-call logging is enabled for quality checks and debugging, CyberWiki stores redacted tutor prompts, conversation contents and model outputs for up to 30 days; access is restricted to administrators. Third-party providers also process your messages in accordance with their own privacy policies.</p>
          <p><span className="text-foreground font-medium">Payment data:</span> your personal email and subscription plan. Card details are handled exclusively by Paystack and are never stored by CyberWiki.</p>
          <p><span className="text-foreground font-medium">Usage analytics:</span> page views, feature interactions, and session events collected through PostHog (anonymised where possible).</p>
          <p><span className="text-foreground font-medium">Technical data:</span> IP address, browser type, and request logs retained briefly by Supabase infrastructure for error diagnosis.</p>
        </Section>

        <Section title="2. Why We Collect It">
          <ul className="list-disc pl-5 space-y-1">
            <li>To verify your identity as a UNIPORT Cybersecurity student and manage your account.</li>
            <li>To deliver AI tutoring, study note generation, and course content features.</li>
            <li>To process subscription payments via Paystack and manage your access tier.</li>
            <li>To moderate student-contributed content before it is published to other students.</li>
            <li>To understand how the platform is used and improve it over time.</li>
            <li>To diagnose and fix bugs and security issues.</li>
          </ul>
        </Section>

        <Section title="3. Legal Basis for Processing">
          <p>
            We process your data on the basis of: (a) your consent given at signup and during use;
            (b) contractual necessity to deliver the services you subscribe to; and (c) our legitimate
            interest in maintaining a secure and functional educational platform.
          </p>
        </Section>

        <Section title="4. Data Sharing">
          <p>We do not sell your personal data. We share data only with:</p>
          <ul className="list-disc pl-5 space-y-1 mt-2">
            <li><span className="text-foreground font-medium">Supabase</span> — database and authentication infrastructure (data hosted in EU-West region).</li>
            <li><span className="text-foreground font-medium">AI providers</span> — your tutor messages are sent to third-party AI services to generate responses. These providers process your messages in accordance with their own data processing terms and privacy policies. You can find a list of our current AI providers by contacting the admin.</li>
            <li><span className="text-foreground font-medium">Paystack</span> — payment processing. Your email and plan are shared to initiate and verify transactions.</li>
            <li><span className="text-foreground font-medium">PostHog</span> — anonymised usage analytics (US Cloud).</li>
            <li><span className="text-foreground font-medium">Vercel</span> — frontend hosting. Vercel may log request metadata.</li>
          </ul>
          <p className="mt-2">
            All third-party providers are bound by their own privacy policies and, where applicable,
            data processing agreements.
          </p>
        </Section>

        <Section title="5. Data Retention">
          <ul className="list-disc pl-5 space-y-1">
            <li>Account and contribution data is retained for as long as your account is active.</li>
            <li>If you request account deletion, your personal data will be removed within 30 days, except where retention is required by law or for fraud prevention.</li>
            <li>When full tutor-call logging is enabled, redacted tutor conversations and model outputs are stored for quality checks for up to 30 days. When logging is disabled, CyberWiki does not retain tutor conversations beyond the active browser session. Third-party AI providers may retain messages they process under their own data retention policies.</li>
            <li>Payment records are retained for 7 years for tax and legal compliance.</li>
          </ul>
        </Section>

        <Section title="6. Your Rights Under the NDPR">
          <p>As a data subject under Nigeria's NDPR, you have the right to:</p>
          <ul className="list-disc pl-5 space-y-1 mt-2">
            <li><span className="text-foreground font-medium">Access</span> — request a copy of the personal data we hold about you.</li>
            <li><span className="text-foreground font-medium">Rectification</span> — ask us to correct inaccurate data.</li>
            <li><span className="text-foreground font-medium">Erasure</span> — request deletion of your account and associated data.</li>
            <li><span className="text-foreground font-medium">Objection</span> — object to processing based on legitimate interest.</li>
            <li><span className="text-foreground font-medium">Portability</span> — request your data in a portable format.</li>
          </ul>
          <p className="mt-2">
            To exercise any of these rights, contact the admin through the platform's issues page.
            We will respond within 30 days.
          </p>
        </Section>

        <Section title="7. Security">
          <p>
            We apply reasonable technical and organisational measures to protect your data, including
            row-level security on the database, JWT-authenticated API access, and HTTPS-only traffic.
            No system is completely secure; you use the platform at your own risk and should use a
            strong, unique password.
          </p>
        </Section>

        <Section title="8. Cookies & Local Storage">
          <p>
            This platform uses browser local storage and session tokens to keep you logged in and
            remember preferences (font size, theme). We do not use third-party advertising cookies.
            PostHog may set a first-party analytics cookie.
          </p>
        </Section>

        <Section title="9. Children">
          <p>
            This platform is not directed at persons under 18. By creating an account you confirm you
            are 18 or older, or using the platform with parental consent.
          </p>
        </Section>

        <Section title="10. Changes to This Policy">
          <p>
            We may update this policy periodically. The "Last updated" date at the top of this page
            reflects the most recent revision. Continued use of the platform after an update constitutes
            acceptance of the revised policy.
          </p>
        </Section>

        <p className="text-xs text-muted-foreground pt-4 border-t border-border">
          See also: <Link to="/terms" className="text-[hsl(var(--cyan))] hover:underline">Terms of Service</Link>
        </p>
      </div>
    </Layout>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <div className="text-sm text-muted-foreground leading-relaxed space-y-2">
        {children}
      </div>
    </section>
  );
}
