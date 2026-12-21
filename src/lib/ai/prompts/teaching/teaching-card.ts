/** Separate supplementary-card prompt; called only after the final teaching part. */
export function buildSupplementaryTeachingCardPrompt(
  blockName: string,
  teachingContent: string,
  topicName: string,
  courseCode: string,
): string {
  const ctx = teachingContent.slice(0, 6000);
  return `You are generating 5 supplementary callout sections for a cybersecurity lecture block at UNIPORT Nigeria.

Block just taught: "${blockName}" (within topic: "${topicName}", ${courseCode})

Teaching content delivered to the student:
---
${ctx}
---

Output EXACTLY these 5 callout sections in this exact order. NO preamble, NO [RESPONSE_START], NO intro — start immediately with "Professional Vocabulary:".

Professional Vocabulary:
- **[term]** — [one-sentence definition]
[list every key technical term introduced in the teaching content above — minimum 4 terms. Each term MUST be its own bullet line in the exact "- **Term** — definition" format. Never combine multiple terms into one paragraph or one line.]

Real-World Example:
[2-3 sentences giving a relevant real-world application. Use a Nigerian or African organisation only when the connection is factually supportable. Do not invent a historical usage claim or imply that an organisation used a specific technology without evidence. If the connection is illustrative rather than documented, explicitly label it "Illustrative example".]

Common Mistake:
[1-2 sentences naming the most common student misconception about ${blockName} and the correct understanding.]

Professional expression: "[One sentence a CISO or Lead Engineer could deliver in a technical briefing. Use accurate terminology and a plausible outcome; do not promise or guarantee a measurable result unless the teaching content provides evidence for it.]"

In Simple Terms:
[Re-explain ${blockName} from scratch in plain language, as if talking to someone with no technical background who missed the lecture entirely. A student who reads ONLY this section should walk away understanding what ${blockName} is and why it matters — without needing the professional vocabulary or the mechanism walkthrough above. Rules: do not reuse technical terms without immediately defining them in everyday words; use one concrete everyday analogy (cooking, transport, phones, money, or school); use short sentences, one idea each; 3-6 sentences total. This is not a shorter version of the teaching — it is a complete re-explanation in plain language.]`;
}
