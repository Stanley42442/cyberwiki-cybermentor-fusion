// src/pages/TermsOfService.tsx
import Layout from '@/components/Layout';
import { Link } from 'react-router-dom';

export default function TermsOfService() {
  return (
    <Layout>
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-8">
        <div>
          <h1 className="text-2xl font-semibold text-foreground mb-1">Terms of Service</h1>
          <p className="text-xs text-muted-foreground">Last updated: June 2026</p>
        </div>

        <Section title="1. About CyberWiki">
          <p>
            CyberWiki (also known as CyberMentor Fusion) is an independent student-run educational platform
            serving the Department of Cybersecurity at the University of Port Harcourt (UNIPORT), Nigeria.
            It is not affiliated with, endorsed by, or operated by UNIPORT. By accessing or using this
            platform, you agree to these Terms of Service.
          </p>
        </Section>

        <Section title="2. Eligibility">
          <p>
            This platform is intended for students currently enrolled in or affiliated with the UNIPORT
            Cybersecurity department. By creating an account, you confirm that the matric number you provide
            is your own and that you are the person it belongs to. Providing false registration information
            is grounds for immediate account suspension.
          </p>
        </Section>

        <Section title="3. User Content & Contributions">
          <ul className="list-disc pl-5 space-y-1">
            <li>
              You retain ownership of content you submit (notes, documents, materials). By submitting,
              you grant CyberWiki a non-exclusive, royalty-free licence to display and process your
              content for educational purposes on this platform.
            </li>
            <li>
              You must only submit content you have the right to share. Do not upload exam papers,
              proprietary course materials, or any content you did not author or do not have permission
              to redistribute.
            </li>
            <li>
              AI-generated study notes are derived from your submitted documents. These are for personal
              study use. CyberWiki does not guarantee their accuracy and accepts no liability for errors
              in AI-generated content.
            </li>
            <li>
              All contributions are subject to admin review before publication. We reserve the right to
              reject or remove any content at our discretion.
            </li>
          </ul>
        </Section>

        <Section title="4. Subscriptions & Payments">
          <ul className="list-disc pl-5 space-y-1">
            <li>
              Paid features (Quiz, Lab, Scenario, and Exam tutor modes) require an active subscription.
              Subscription fees are stated on the Subscribe page and are denominated in Nigerian Naira (₦).
            </li>
            <li>
              Monthly and Annual plans are recurring. You authorise us to charge your payment method on
              the same date each billing cycle. You may cancel at any time through the Paystack customer
              portal; cancellation takes effect at the end of the current billing period.
            </li>
            <li>
              The Semester plan is a one-time payment valid for approximately five (5) months from the
              date of purchase. It does not auto-renew.
            </li>
            <li>
              Payments are processed by Paystack. We do not store your card details. Paystack's own
              terms and privacy policy apply to the payment transaction.
            </li>
            <li>
              Refunds are evaluated case-by-case. If you believe you were charged in error, contact us
              within 7 days of the charge.
            </li>
          </ul>
        </Section>

        <Section title="5. Acceptable Use">
          <p>You agree not to:</p>
          <ul className="list-disc pl-5 space-y-1 mt-2">
            <li>Share your account credentials or allow others to use your subscription.</li>
            <li>Attempt to reverse-engineer, scrape, or extract AI model outputs at scale.</li>
            <li>Use the platform to generate or distribute harmful, misleading, or unlawful content.</li>
            <li>Circumvent rate limits, access controls, or payment gates through technical means.</li>
          </ul>
        </Section>

        <Section title="6. AI Services">
          <p>
            AI tutoring is powered by third-party AI providers. Responses are generated automatically
            and may contain errors, outdated information, or hallucinations. AI output is a study aid —
            it does not replace your lecturers, textbooks, or your own judgment. CyberWiki accepts no
            liability for decisions made based on AI-generated content.
          </p>
          <p>
            Do not include sensitive personal information (such as passwords, ID numbers, or financial
            details) in your tutor conversations.
          </p>
        </Section>

        <Section title="7. Intellectual Property">
          <p>
            The CyberWiki name, logo, and platform design are the property of the platform owner. Course
            materials and study notes contributed by students remain the property of their respective
            authors. Nothing in these terms transfers intellectual property rights to CyberWiki beyond
            the limited licence described in Section 3.
          </p>
        </Section>

        <Section title="8. Disclaimers & Limitation of Liability">
          <p>
            The platform is provided "as is" without warranty of any kind. We do not guarantee uptime,
            accuracy of AI responses, or the completeness of student-submitted content. To the maximum
            extent permitted by applicable Nigerian law, CyberWiki and its operators shall not be liable
            for any indirect, incidental, or consequential damages arising from use of this platform.
          </p>
        </Section>

        <Section title="9. Termination">
          <p>
            We reserve the right to suspend or terminate accounts that violate these Terms, abuse the
            AI system, or engage in fraudulent payment activity, with or without prior notice.
          </p>
        </Section>

        <Section title="10. Governing Law">
          <p>
            These Terms are governed by the laws of the Federal Republic of Nigeria. Any disputes shall
            be resolved under Nigerian jurisdiction.
          </p>
        </Section>

        <Section title="11. Changes to These Terms">
          <p>
            We may update these Terms from time to time. Continued use of the platform after changes are
            posted constitutes acceptance of the revised Terms. We will note the "Last updated" date at
            the top of this page when changes are made.
          </p>
        </Section>

        <Section title="12. Contact">
          <p>
            For questions about these Terms, reach out through the platform's issues page or contact the
            admin via the dashboard.
          </p>
        </Section>

        <p className="text-xs text-muted-foreground pt-4 border-t border-border">
          See also: <Link to="/privacy" className="text-[hsl(var(--cyan))] hover:underline">Privacy Policy</Link>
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
