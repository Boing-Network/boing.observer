import type { SeoFacts } from "@/lib/seo-facts";

/**
 * Server-rendered summary of a block / tx / account page. Rendered below the live client view so the first HTML
 * a crawler receives is specific to the page (see `src/lib/seo-facts.ts`).
 */
export function SeoFactsSection({ facts }: { facts: SeoFacts | null }) {
  if (!facts) return null;
  return (
    <section aria-label="Summary" className="mt-8 border-t border-[var(--border-color)] pt-4 text-sm text-[var(--text-secondary)]">
      <p>{facts.summary}</p>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
        {facts.facts.map((f) => (
          <div key={f.label} className="contents">
            <dt className="text-[var(--text-muted)]">{f.label}</dt>
            <dd className="min-w-0 break-all font-mono text-xs leading-5">{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
