import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getPrefs, Prefs, savePrefs } from '@/lib/conceptMemory';

const OPTIONS = [
  { key: 'depth', label: 'Depth', values: [['foundation', 'From the basics'], ['standard', 'Standard'], ['deep', 'Go deep']] },
  { key: 'tone', label: 'Tone', values: [['lecturer', 'Lecturer'], ['friendly', 'Friendly'], ['direct', 'Straight to the point']] },
  { key: 'example_style', label: 'Examples', values: [['nigerian', 'Nigerian organisations'], ['everyday', 'Everyday life'], ['technical', 'Hands-on technical']] },
] as const;

const LearningStyle = ({ userId }: { userId: string }) => {
  const [style, setStyle] = useState<Partial<Prefs>>({});

  useEffect(() => { getPrefs(userId).then(p => p && setStyle(p)); }, [userId]);

  const change = async (key: keyof Prefs, value: string) => {
    const before = style;
    setStyle({ ...style, [key]: value });
    try { await savePrefs(userId, { [key]: value }); toast.success('Saved'); }
    catch { setStyle(before); toast.error('Could not save'); }
  };

  return (
    <div className="card-cyber p-5 mb-6">
      <h2 className="font-semibold text-foreground mb-3">How should the tutor teach you?</h2>
      {OPTIONS.map(o => (
        <label key={o.key} className="flex items-center justify-between gap-3 mb-2 text-sm text-foreground">
          {o.label}
          <select value={style[o.key] ?? o.values[o.key === 'depth' ? 1 : 0][0]} onChange={e => change(o.key, e.target.value)}
            className="px-3 py-2 rounded-lg bg-background border border-border text-sm">
            {o.values.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      ))}
    </div>
  );
};

export default LearningStyle;
