/**
 * TutorTypingIndicator
 *
 * Replaces the static "..." dots with a rotating set of context-aware messages
 * that glow (dim → bright → dim) using a CSS keyframe animation.
 *
 * Used in two states:
 *   - streamingContent === '' : model has been called but first token hasn't arrived
 *     (the long wait before gemma starts speaking — the most important state to fill)
 *   - loading / summarising   : non-stream loading (grading, summarising, etc.)
 *
 * Props:
 *   variant: 'generating' (default) | 'grading' | 'summarising'
 */

import { useEffect, useState } from 'react';

const GENERATING_MESSAGES = [
  'Building your explanation…',
  'Thinking through the concept…',
  'Constructing your lesson blocks…',
  'Formulating examples…',
  'Preparing a detailed response…',
  'Organising the teaching stages…',
  'Working through the logic…',
  'Pulling the concepts together…',
  'Crafting your lesson…',
  'Almost ready…',
];

const GRADING_MESSAGES = [
  'Reviewing your answer…',
  'Checking your reasoning…',
  'Analysing your response…',
  'Evaluating your logic…',
];

const SUMMARISING_MESSAGES = [
  'Summarising the session…',
  'Reviewing what we covered…',
  'Wrapping up the lesson…',
];

const INTERVAL_MS = 3_200; // rotate every 3.2 s

interface Props {
  variant?: 'generating' | 'grading' | 'summarising';
}

export default function TutorTypingIndicator({ variant = 'generating' }: Props) {
  const messages =
    variant === 'grading'
      ? GRADING_MESSAGES
      : variant === 'summarising'
      ? SUMMARISING_MESSAGES
      : GENERATING_MESSAGES;

  const [index, setIndex] = useState(() => Math.floor(Math.random() * messages.length));
  const [visible, setVisible] = useState(true); // for fade-swap

  useEffect(() => {
    // Rotate: fade out → swap text → fade in
    const id = setInterval(() => {
      setVisible(false);
      setTimeout(() => {
        setIndex(i => (i + 1) % messages.length);
        setVisible(true);
      }, 350); // cross-fade window
    }, INTERVAL_MS);
    return () => clearInterval(id);
  }, [messages.length]);

  return (
    <span
      className="tutor-typing-indicator"
      style={{
        opacity: visible ? 1 : 0,
        transition: 'opacity 0.35s ease',
        display: 'inline-block',
      }}
    >
      {messages[index]}
    </span>
  );
}
