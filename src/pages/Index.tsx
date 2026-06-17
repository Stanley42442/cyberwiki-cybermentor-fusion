import { Link } from "react-router-dom";
import { ChevronRight, Monitor, Users, FileText, Brain, BookOpen, Target } from "lucide-react";
import Layout from "@/components/Layout";
import { useCourses } from "@/lib/courses-context";
import { useContributions } from "@/lib/contributions-context";
import { yearLevelMeta } from "@/lib/placeholder-data";
import {
  motion,
  useScroll,
  useTransform,
  useSpring,
  useMotionValue,
  useMotionTemplate,
  useInView,
} from "framer-motion";
import { useRef, useEffect, useState, useCallback } from "react";
import { useTheme } from "@/lib/theme-context";

// ── Count-up hook (rAF-based, fires once on first viewport entry) ────────
function useCountUp(target: number, duration = 1400) {
  const [count, setCount] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const isInView = useInView(ref, { once: true });

  useEffect(() => {
    if (!isInView || target === 0) return;
    let startTime: number | null = null;
    const animate = (ts: number) => {
      if (!startTime) startTime = ts;
      const progress = Math.min((ts - startTime) / duration, 1);
      // ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      setCount(Math.round(eased * target));
      if (progress < 1) requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);
  }, [isInView, target, duration]);

  return { count, ref };
}

// ── 3D tilt card (mouse-move rotate on desktop, neutral on touch) ────────
function TiltCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotateX = useSpring(useTransform(y, [-0.5, 0.5], [7, -7]), { stiffness: 280, damping: 28 });
  const rotateY = useSpring(useTransform(x, [-0.5, 0.5], [-7, 7]), { stiffness: 280, damping: 28 });
  const glowX = useTransform(x, [-0.5, 0.5], ["0%", "100%"]);
  const glowY = useTransform(y, [-0.5, 0.5], ["0%", "100%"]);
  // glowX/glowY are MotionValues — interpolating them directly into a plain
  // template string (`...${glowX}...`) only stringifies the object once at
  // render time and never updates, and was producing an invalid `background`
  // value in some browsers. useMotionTemplate is the framer-motion-aware way
  // to build a CSS string from live motion values.
  const glowBackground = useMotionTemplate`radial-gradient(circle at ${glowX} ${glowY}, hsl(192 100% 50% / 0.08) 0%, transparent 60%)`;

  const onMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - r.left) / r.width - 0.5);
    y.set((e.clientY - r.top) / r.height - 0.5);
  }, [x, y]);

  const onLeave = useCallback(() => { x.set(0); y.set(0); }, [x, y]);

  return (
    <motion.div
      className={`relative ${className}`}
      style={{ rotateX, rotateY, transformPerspective: 900 }}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
    >
      {/* Moving shine layer */}
      <motion.div
        className="pointer-events-none absolute inset-0 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity"
        style={{
          background: glowBackground,
        }}
      />
      {children}
    </motion.div>
  );
}

// ── Floating cyber particles in hero ────────────────────────────────────
function FloatingParticles() {
  const dots = Array.from({ length: 22 }, (_, i) => ({
    id: i,
    x: (i * 47 + 11) % 100,
    y: (i * 31 + 7) % 100,
    size: (i % 3) + 1.5,
    dur: 7 + (i % 5),
    delay: (i * 0.4) % 3,
  }));
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {dots.map(d => (
        <motion.div
          key={d.id}
          className="absolute rounded-full bg-primary/25"
          style={{ left: `${d.x}%`, top: `${d.y}%`, width: d.size, height: d.size }}
          animate={{ y: [-18, 18, -18], opacity: [0.2, 0.7, 0.2] }}
          transition={{ duration: d.dur, delay: d.delay, repeat: Infinity, ease: "easeInOut" }}
        />
      ))}
    </div>
  );
}

// ── Shared variants ──────────────────────────────────────────────────────
const fadeUp = {
  hidden:  { opacity: 0, y: 28 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.55, ease: "easeOut" } },
};
const stagger = {
  hidden:  {},
  visible: { transition: { staggerChildren: 0.10, delayChildren: 0.05 } },
};

// ── Main page ────────────────────────────────────────────────────────────
const Index = () => {
  const { courses }       = useCourses();
  const { contributions } = useContributions();

  const totalCourses      = courses.filter(c => c.visible).length;
  const totalContributors = new Set(contributions.map(c => c.authorMatNumber)).size;
  const totalNotes        = contributions.filter(c => c.status === "admin_approved").length;

  const courseCount       = useCountUp(totalCourses);
  const contributorCount  = useCountUp(totalContributors);
  const noteCount         = useCountUp(totalNotes);

  const { theme } = useTheme();

  // Hero background switches based on mode.
  // NOTE: both use background-size:cover + background-position:center (set in style prop
  // below, not just className) so both images fill the container identically.
  // Layered backgrounds (first listed paints on top):
  //  1. a soft radial "pool" centered on the text column, so headline/sub-copy
  //     stay legible without flattening the artwork everywhere else
  //  2. a light top-to-bottom wash for overall contrast
  //  3. the actual artwork, now far less obscured than before
  const heroBg = theme === "light"
    ? "radial-gradient(ellipse 65% 55% at 50% 38%, rgba(225,236,250,0.55), transparent 70%), linear-gradient(to bottom, rgba(225,236,250,0.10), rgba(225,236,250,0.38)), url('/herosection-light.jpg')"
    : "radial-gradient(ellipse 65% 55% at 50% 38%, rgba(5,11,22,0.62), transparent 70%), linear-gradient(to bottom, rgba(5,11,22,0.28), rgba(5,11,22,0.5)), url('/herosection.webp')";
  const heroRef   = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const bgY       = useTransform(scrollYProgress, [0, 1], ["0%", "28%"]);
  const heroOpacity = useTransform(scrollYProgress, [0, 0.85], [1, 0]);
  const heroTextY = useTransform(scrollYProgress, [0, 1], ["0%", "12%"]);

  return (
    <Layout>

      {/* ════════════ HERO ════════════ */}
      <section
        ref={heroRef}
        className="relative overflow-hidden min-h-[520px] flex items-center justify-center text-center px-4 border-b border-border"
      >
        {/* Parallax background */}
        <motion.div
          className="absolute inset-0 scanlines"
          style={{
            backgroundImage: heroBg,
            backgroundSize: "cover",
            backgroundPosition: "center center",
            y: bgY,
            scale: 1.12,
          }}
          aria-hidden="true"
        />

        <FloatingParticles />

        {/* Hero content */}
        <motion.div
          className="relative z-10 py-20 md:py-32 max-w-2xl mx-auto"
          style={{ y: heroTextY, opacity: heroOpacity }}
        >
          {/* Badge */}
          <motion.div
            className="mb-6 inline-flex items-center gap-2 px-4 py-2 rounded-full border border-border bg-card/75 backdrop-blur-sm font-mono text-xs text-muted-foreground"
            initial={{ opacity: 0, scale: 0.88 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.45, ease: "backOut" }}
          >
            <motion.span
              className="text-primary"
              animate={{ scale: [1, 1.35, 1] }}
              transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
            >⚡</motion.span>
            Department of Cybersecurity • University of Port Harcourt
          </motion.div>

          {/* Headline */}
          <motion.h1
            className="text-4xl md:text-6xl font-bold text-foreground mb-4 leading-tight"
            style={{
              textShadow: theme === "light"
                ? "0 2px 16px rgba(255,255,255,0.85), 0 1px 3px rgba(255,255,255,0.6)"
                : "0 2px 16px rgba(0,0,0,0.7), 0 1px 3px rgba(0,0,0,0.5)",
            }}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.18, duration: 0.6, ease: "easeOut" }}
          >
            Every year's knowledge,{" "}
            <span className="text-gradient-green text-glow">one place</span>
          </motion.h1>

          {/* Sub-copy */}
          <motion.p
            className="text-muted-foreground max-w-lg mx-auto mb-8 text-sm md:text-base leading-relaxed"
            style={{
              textShadow: theme === "light"
                ? "0 1px 8px rgba(255,255,255,0.8)"
                : "0 1px 8px rgba(0,0,0,0.65)",
            }}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.3, duration: 0.6 }}
          >
            Student-contributed notes compiled by AI into course references — plus a personal AI tutor that knows your career path, your level, and your weak areas.
          </motion.p>

          {/* CTA buttons */}
          <motion.div
            className="flex flex-col sm:flex-row items-center justify-center gap-3"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.42, duration: 0.55 }}
          >
            <Link
              to="/browse"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-all duration-200 hover:scale-105 border-glow min-h-[48px]"
            >
              Browse Courses <ChevronRight className="h-4 w-4" />
            </Link>
            <Link
              to="/tutor"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl border border-primary/50 bg-card/85 backdrop-blur-sm text-primary font-semibold text-sm shadow-sm hover:bg-card hover:border-primary/70 transition-all duration-200 hover:scale-105 min-h-[48px]"
            >
              <Brain className="h-4 w-4" /> Try AI Tutor
            </Link>
          </motion.div>

          {/* Scroll cue */}
          <motion.div
            className="mt-14 flex justify-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 1.4 }}
            aria-hidden="true"
          >
            <div className="w-5 h-8 rounded-full border-2 border-muted-foreground/30 flex justify-center pt-1.5">
              <motion.div
                className="w-1 h-1.5 rounded-full bg-primary/60"
                animate={{ y: [0, 12, 0] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
              />
            </div>
          </motion.div>
        </motion.div>
      </section>

      {/* ════════════ STATS ════════════ */}
      <section className="border-y border-border py-8">
        <div className="container mx-auto px-4 grid grid-cols-3 divide-x divide-border text-center">
          {[
            { r: courseCount.ref,      n: courseCount.count,      icon: <Monitor className="h-5 w-5" />,  label: "Courses"      },
            { r: contributorCount.ref, n: contributorCount.count, icon: <Users className="h-5 w-5" />,    label: "Contributors" },
            { r: noteCount.ref,        n: noteCount.count,        icon: <FileText className="h-5 w-5" />, label: "Notes"        },
          ].map((s, i) => (
            <motion.div
              key={s.label}
              ref={s.r}
              className="py-2"
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.1, duration: 0.45 }}
            >
              <div className="flex items-center justify-center gap-2 text-2xl md:text-3xl font-bold text-primary text-glow-cyan">
                {s.icon} {s.n}
              </div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">{s.label}</p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* ════════════ AI TUTOR CARD ════════════ */}
      <section className="container mx-auto px-4 py-14">
        <motion.div
          initial={{ opacity: 0, x: -36 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: 0.65, ease: "easeOut" }}
        >
          <TiltCard className="group card-cyber p-6 md:p-10 glow-green">
            <div className="flex flex-col md:flex-row md:items-center gap-8">
              <div className="flex-1">
                <motion.div
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-primary/30 bg-primary/5 text-xs font-mono text-primary mb-4"
                  initial={{ opacity: 0 }} whileInView={{ opacity: 1 }}
                  viewport={{ once: true }} transition={{ delay: 0.3 }}
                >
                  ✦ NEW — AI Tutor
                </motion.div>
                <h2 className="text-2xl md:text-3xl font-bold text-foreground mb-3">
                  Your personal cybersecurity mentor
                </h2>
                <p className="text-muted-foreground text-sm leading-relaxed mb-6 max-w-md">
                  Picks up where study notes end. Teaches to your career path (SOC Analyst, Pentester, Cloud Engineer and more), adapts to your level, and remembers your weak areas. Includes course-aware mode — open a course and it teaches from the actual study notes.
                </p>
                <motion.div
                  className="flex flex-wrap gap-3"
                  variants={stagger} initial="hidden"
                  whileInView="visible" viewport={{ once: true }}
                >
                  {[
                    { icon: <BookOpen className="h-3.5 w-3.5" />, label: "Learn mode" },
                    { icon: <Target className="h-3.5 w-3.5" />,   label: "Quiz & Exam" },
                    { icon: <span className="text-xs">🧪</span>,  label: "Hands-on Lab" },
                    { icon: <span className="text-xs">🏢</span>,  label: "Real-World Scenarios" },
                  ].map(f => (
                    <motion.span
                      key={f.label}
                      variants={fadeUp}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary border border-border text-xs text-foreground font-medium"
                    >
                      {f.icon} {f.label}
                    </motion.span>
                  ))}
                </motion.div>
              </div>
              <div className="flex flex-col items-start md:items-center gap-3 flex-shrink-0">
                <Link
                  to="/tutor"
                  className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-8 py-4 rounded-xl bg-primary text-primary-foreground font-bold text-sm hover:bg-primary/90 transition-all duration-200 hover:scale-105 min-h-[52px]"
                >
                  <Brain className="h-4 w-4" /> Start Learning
                </Link>
                <p className="text-xs text-muted-foreground font-mono text-center">
                  Free for verified UNIPORT students
                </p>
              </div>
            </div>
          </TiltCard>
        </motion.div>
      </section>

      {/* ════════════ YEAR LEVEL CARDS ════════════ */}
      <section className="container mx-auto px-4 pb-14">
        <motion.div
          className="text-center mb-10"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
        >
          <h2 className="text-2xl md:text-3xl font-bold text-foreground mb-2">Browse by Year Level</h2>
          <p className="text-muted-foreground text-sm">Select your year to find relevant courses and resources</p>
        </motion.div>

        <motion.div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
          variants={stagger} initial="hidden"
          whileInView="visible" viewport={{ once: true, margin: "-50px" }}
        >
          {yearLevelMeta.map((yl) => {
            const yearCourses = courses.filter(c => c.yearLevel === yl.level && c.visible);
            return (
              <motion.div key={yl.level} variants={fadeUp}>
                <TiltCard className="group h-full">
                  <Link to={`/year/${yl.level}`} className="card-cyber p-6 block min-h-[140px] h-full">
                    <motion.span
                      className="text-3xl mb-3 block"
                      whileHover={{ scale: 1.25, rotate: [0, -8, 8, 0] }}
                      transition={{ duration: 0.38 }}
                    >
                      {yl.icon}
                    </motion.span>
                    <h3 className="font-bold text-foreground mb-1 text-sm">{yl.title}</h3>
                    <p className="text-muted-foreground text-xs mb-3 leading-relaxed">{yl.description}</p>
                    <span className="text-xs text-primary font-mono-cyber">
                      {yearCourses.length} courses →
                    </span>
                  </Link>
                </TiltCard>
              </motion.div>
            );
          })}
        </motion.div>
      </section>

      {/* ════════════ CTA ════════════ */}
      <section className="container mx-auto px-4 pb-16">
        <motion.div
          className="card-cyber p-8 md:p-10 text-center"
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
        >
          <h2 className="text-xl md:text-2xl font-bold text-foreground mb-3">Share What You Know</h2>
          <p className="text-muted-foreground text-sm max-w-md mx-auto mb-6 leading-relaxed">
            Your notes directly power the AI tutor for every student who studies this course after you.
            Good contributors are publicly recognised on the leaderboard.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link
              to="/contribute"
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-all duration-200 hover:scale-105 min-h-[48px]"
            >
              Contribute Notes
            </Link>
            <Link
              to="/leaderboard"
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl border border-border text-muted-foreground font-medium text-sm hover:bg-secondary hover:text-foreground transition-colors min-h-[48px]"
            >
              View Leaderboard
            </Link>
          </div>
        </motion.div>
      </section>

    </Layout>
  );
};

export default Index;
