import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageSquarePlus, X, Send, CheckCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { log } from '@/lib/logger';

const CATEGORIES = [
  { value: 'bug', label: '🐛 Bug Report' },
  { value: 'feature', label: '💡 Feature Request' },
  { value: 'ui', label: '🎨 UI / UX' },
  { value: 'performance', label: '⚡ Performance' },
  { value: 'content', label: '📝 Content Issue' },
  { value: 'other', label: '📌 Other' },
];

const FeedbackWidget = () => {
  const location = useLocation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [category, setCategory] = useState('bug');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [contactEmail, setContactEmail] = useState('');

  // Hide on admin pages
  if (location.pathname.startsWith('/admin')) return null;

  const reset = () => {
    setCategory('bug');
    setTitle('');
    setDescription('');
    setContactEmail('');
    setSubmitted(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;

    setSubmitting(true);
    try {
      // Generate a simple group key from category + normalized title words
      const groupKey = `${category}:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`;

      const { error } = await supabase.from('feedback').insert({
        category,
        title: title.trim(),
        description: description.trim(),
        contact_email: contactEmail.trim() || null,
        user_id: user?.id || null,
        group_key: groupKey,
        page_url: location.pathname,
      });

      if (error) {
        log.error('FeedbackWidget', 'Failed to submit feedback', { error: error.message });
        return;
      }

      log.info('FeedbackWidget', 'Feedback submitted', { category, title: title.trim() });
      setSubmitted(true);
      setTimeout(() => {
        setOpen(false);
        reset();
      }, 2000);
    } catch (err) {
      log.error('FeedbackWidget', 'Unexpected error submitting feedback', { error: String(err) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {/* Floating Action Button */}
      <button
        onClick={() => { setOpen(!open); if (submitted) reset(); }}
        className="fixed bottom-6 right-6 z-50 h-14 w-14 rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary/90 transition-all duration-300 flex items-center justify-center group border-glow"
        aria-label="Send Feedback"
        id="feedback-widget-trigger"
      >
        <AnimatePresence mode="wait">
          {open ? (
            <motion.div key="close" initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 90, opacity: 0 }}>
              <X className="h-6 w-6" />
            </motion.div>
          ) : (
            <motion.div key="open" initial={{ rotate: 90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: -90, opacity: 0 }}>
              <MessageSquarePlus className="h-6 w-6" />
            </motion.div>
          )}
        </AnimatePresence>
      </button>

      {/* Feedback Modal */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            transition={{ duration: 0.2 }}
            className="fixed bottom-24 right-6 z-50 w-[360px] max-w-[calc(100vw-3rem)] bg-card border border-border rounded-2xl shadow-2xl overflow-hidden"
            id="feedback-widget-panel"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-border bg-secondary/30">
              <h3 className="font-bold text-foreground text-sm flex items-center gap-2">
                <MessageSquarePlus className="h-4 w-4 text-primary" />
                Send Feedback
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">Help us improve CyberWiki</p>
            </div>

            {submitted ? (
              /* Success State */
              <div className="px-5 py-10 text-center">
                <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 300 }}>
                  <CheckCircle className="h-12 w-12 text-primary mx-auto mb-3" />
                </motion.div>
                <p className="font-semibold text-foreground text-sm">Thank you!</p>
                <p className="text-xs text-muted-foreground mt-1">Your feedback has been submitted.</p>
              </div>
            ) : (
              /* Form */
              <form onSubmit={handleSubmit} className="px-5 py-4 space-y-3">
                {/* Category */}
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Category</label>
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground text-sm focus:ring-1 focus:ring-primary focus:border-primary outline-none transition-colors"
                    id="feedback-category"
                  >
                    {CATEGORIES.map(c => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>

                {/* Title */}
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                    placeholder="Brief summary of the issue"
                    className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground text-sm placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-primary focus:border-primary outline-none transition-colors"
                    required
                    maxLength={120}
                    id="feedback-title"
                  />
                </div>

                {/* Description */}
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Description</label>
                  <textarea
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    placeholder="Describe the issue or suggestion in detail..."
                    rows={3}
                    className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground text-sm placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-primary focus:border-primary outline-none transition-colors resize-none"
                    required
                    maxLength={2000}
                    id="feedback-description"
                  />
                </div>

                {/* Contact Email (optional) */}
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1 block">Contact Email <span className="text-muted-foreground/50">(optional)</span></label>
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={e => setContactEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="w-full px-3 py-2 rounded-lg bg-background border border-border text-foreground text-sm placeholder:text-muted-foreground/50 focus:ring-1 focus:ring-primary focus:border-primary outline-none transition-colors"
                    id="feedback-email"
                  />
                </div>

                {/* Submit */}
                <button
                  type="submit"
                  disabled={submitting || !title.trim() || !description.trim()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px]"
                  id="feedback-submit"
                >
                  {submitting ? (
                    <span className="flex items-center gap-2"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></span>
                  ) : (
                    <><Send className="h-4 w-4" /> Submit Feedback</>
                  )}
                </button>
              </form>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export default FeedbackWidget;
