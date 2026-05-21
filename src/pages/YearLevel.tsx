import { useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Layout from "@/components/Layout";
import { useCourses } from "@/lib/courses-context";
import { useContributions } from "@/lib/contributions-context";
import { yearLevelMeta } from "@/lib/placeholder-data";
import { motion, useMotionValue, useSpring, useTransform, AnimatePresence } from "framer-motion";

function TiltCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotateX = useSpring(useTransform(y, [-0.5, 0.5], [5, -5]), { stiffness: 260, damping: 26 });
  const rotateY = useSpring(useTransform(x, [-0.5, 0.5], [-5, 5]), { stiffness: 260, damping: 26 });
  const onMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - r.left) / r.width - 0.5);
    y.set((e.clientY - r.top) / r.height - 0.5);
  }, [x, y]);
  const onLeave = useCallback(() => { x.set(0); y.set(0); }, [x, y]);
  return (
    <motion.div className={className} style={{ rotateX, rotateY, transformPerspective: 800 }} onMouseMove={onMove} onMouseLeave={onLeave}>
      {children}
    </motion.div>
  );
}

const stagger = { hidden: {}, visible: { transition: { staggerChildren: 0.07 } } };
const fadeUp  = { hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0, transition: { duration: 0.45 } } };

const YearLevel = () => {
  const { level } = useParams();
  const yearNum = Number(level);
  const { courses } = useCourses();
  const { contributions } = useContributions();
  const [filter, setFilter] = useState<"all" | "1" | "2">("all");

  const meta = yearLevelMeta.find(y => y.level === yearNum);
  const yearCourses = courses.filter(c => c.yearLevel === yearNum && c.visible);
  const filtered = filter === "all" ? yearCourses : yearCourses.filter(c => c.semester === Number(filter));

  if (!meta) {
    return <Layout><div className="flex-1 flex items-center justify-center text-muted-foreground">Year not found</div></Layout>;
  }

  return (
    <Layout>
      <div className="container mx-auto px-4 py-8 flex-1">
        <Link to="/browse" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-6 transition-colors">
          <ArrowLeft className="h-4 w-4" /> Back to Browse
        </Link>

        <div className="flex items-center gap-3 mb-2">
          <span className="text-3xl">{meta.icon}</span>
          <h1 className="text-3xl font-bold text-foreground">{meta.title}</h1>
        </div>
        <p className="text-muted-foreground text-sm mb-6">{meta.description}</p>

        <div className="flex gap-1 mb-8">
          {[{ key: "all", label: "All Courses" }, { key: "1", label: "1st Semester" }, { key: "2", label: "2nd Semester" }].map((tab) => (
            <button key={tab.key} onClick={() => setFilter(tab.key as typeof filter)}
              className={`px-4 py-2 text-sm rounded-lg transition-colors ${filter === tab.key ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              {tab.label}
            </button>
          ))}
        </div>

        <motion.div
          className="grid grid-cols-1 md:grid-cols-2 gap-4"
          variants={stagger} initial="hidden"
          whileInView="visible" viewport={{ once: true, margin: "-30px" }}
        >
          {filtered.map((course) => {
            const contribCount = contributions.filter(c => c.courseId === course.id).length;
            return (
              <motion.div key={course.id} variants={fadeUp}>
                <TiltCard>
                  <Link to={`/course/${course.id}`} className="card-cyber p-5 block h-full overflow-hidden">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="badge-code">{course.code}</span>
                      <span className="badge-semester">Sem {course.semester}</span>
                    </div>
                    <h3 className="font-semibold text-foreground mb-1 line-clamp-2 break-words">{course.title}</h3>
                    <p className="text-sm text-muted-foreground mb-2">{course.description}</p>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      <span>{course.contributorCount} contributors</span>
                      <span>{contribCount} contributions</span>
                    </div>
                  </Link>
                </TiltCard>
              </motion.div>
            );
          })}
        </motion.div>
      </div>
    </Layout>
  );
};

export default YearLevel;
