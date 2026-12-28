import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { PdfDocument } from "@/components/pdf-document";
import { QA_DOC_URL, SITE_URL } from "@/lib/constants";
import { publicPdfSrc } from "@/lib/public-pdf";
import { BRAND } from "@/lib/brand";
import { TestnetStatus } from "@/components/testnet-status";
import {
  CONTENT_BLOCKLIST_TERMS,
  EVALUATION_STEPS,
  HARD_RULES,
  OPCODES,
  QA_GATE_RULES_AS_OF,
  RPC_QA_ERRORS,
  SOFT_RULES,
  VALID_PURPOSE_CATEGORIES,
} from "@/lib/qa-gate-rules";

export const metadata: Metadata = {
  title: "Quality Gate rules",
  description:
    "Plain-language and operational catalog of the Boing Quality Gate: transparent Allow, Reject, and Unsure rules a deployment must pass before it reaches the ledger. Public testnet — mainnet not live.",
  openGraph: {
    title: "Boing Quality Gate rules | Boing Observer",
    description:
      "Observable rules for Boing Network deployments. Automated checks handle clear cases. The community pool reviews edge cases.",
  },
  alternates: {
    canonical: `${SITE_URL}/qa/rules`,
  },
  keywords: ["Boing QA", "deployment rules", "quality assurance", "content policy", "Boing Network"],
};

function RuleTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="bg-boing-navy-mid/80 text-[var(--text-muted)]">
          <tr>
            {headers.map((h) => (
              <th key={h} className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-[var(--border-color)] align-top">
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-2 text-[var(--text-secondary)]">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function QaGateRulesPage() {
  const pdfSrc = publicPdfSrc("QA-GATE-RULES.pdf");

  return (
    <article className="mx-auto max-w-4xl space-y-10">
      <nav aria-label="Breadcrumb" className="text-sm">
        <ol className="flex flex-wrap items-center gap-2 text-[var(--text-muted)]">
          <li>
            <Link href="/" className="text-network-cyan hover:underline">
              Home
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li>
            <Link href="/qa" className="text-network-cyan hover:underline">
              QA
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="text-[var(--text-primary)]">Rules</li>
        </ol>
      </nav>

      <header>
        <h1 className="page-title font-display">{BRAND.qualityGateName} rules</h1>
        <div className="mt-3">
          <TestnetStatus />
        </div>
        <div className="mt-4 max-w-2xl space-y-3 leading-relaxed text-[var(--text-secondary)]">
          <p>{BRAND.qualityGateSummary}</p>
          <p>
            <strong className="text-[var(--text-primary)]">Allow</strong> means the deployment met the published rules
            and can be included in a block. <strong className="text-[var(--text-primary)]">Reject</strong> means it
            failed a published rule and is not accepted — the response names the rule.{" "}
            <strong className="text-[var(--text-primary)]">Unsure</strong> means the automated checks were not decisive,
            so the community pool reviews it. {BRAND.outcomesVisible}
          </p>
          <p>{BRAND.transparentDefault}</p>
          <p>{BRAND.reduceMalicious}</p>
          <p>{BRAND.protocolChecks}</p>
          <p className="text-sm text-[var(--text-muted)]">
            The tables below are the operational catalog from protocol crate{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-sm">boing-qa</code> as of {QA_GATE_RULES_AS_OF}.
            List contents (hashes, patterns, terms) can change by governance. Rule IDs and matching logic are code.
            The live registry on the RPC you query is the authority for what is enforced right now.
          </p>
        </div>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Pre-flight:{" "}
          <Link href="/tools/qa-check" className="text-network-cyan hover:underline">
            QA pre-flight
          </Link>
          {" · "}
          Live queue:{" "}
          <Link href="/qa" className="text-network-cyan hover:underline">
            Quality Gate
          </Link>
          {" · "}
          Design spec:{" "}
          <a href={QA_DOC_URL} target="_blank" rel="noopener noreferrer" className="text-network-cyan hover:underline">
            QUALITY-ASSURANCE-NETWORK.md
          </a>
        </p>
      </header>

      <PdfDocument src={pdfSrc} title="Boing Quality Gate rules" fileName="QA-GATE-RULES.pdf" />

      <section className="glass-card border-amber-500/30 bg-amber-950/15 p-4 sm:p-5" aria-labelledby="live-heading">
        <h2 id="live-heading" className="font-display text-lg font-semibold text-amber-100">
          Live public testnet vs baseline catalog
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          When first launched on {QA_GATE_RULES_AS_OF}, <code className="rounded bg-white/10 px-1 text-xs">boing_getQaRegistry</code>{" "}
          started empty with max bytecode <strong className="text-[var(--text-primary)]">32,768</strong> bytes. Governance
          updates the active <code className="rounded bg-white/10 px-1 text-xs">blocklist</code>,{" "}
          <code className="rounded bg-white/10 px-1 text-xs">scam_patterns</code>,{" "}
          <code className="rounded bg-white/10 px-1 text-xs">always_review_categories</code>, and{" "}
          <code className="rounded bg-white/10 px-1 text-xs">content_blocklist</code> (including the {CONTENT_BLOCKLIST_TERMS.length} English terms below)
          via <code className="rounded bg-white/10 px-1 text-xs">qa_registry</code> proposals or operator policy updates. Check the{" "}
          <Link href="/qa" className="text-network-cyan hover:underline">
            live Quality Gate
          </Link>{" "}
          or call <code className="rounded bg-white/10 px-1 text-xs">boing_getQaRegistry</code> to inspect the exact rules enforced right now.
        </p>
      </section>

      <section className="space-y-3" aria-labelledby="outcomes-heading">
        <h2 id="outcomes-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Outcomes
        </h2>
        <RuleTable
          headers={["Outcome", "RPC", "Meaning"]}
          rows={[
            [
              <strong key="a" className="text-emerald-300">
                Allow
              </strong>,
              "submit succeeds",
              "Eligible for inclusion in a block.",
            ],
            [
              <strong key="r" className="text-red-300">
                Reject
              </strong>,
              <code key="c" className="rounded bg-white/10 px-1 text-xs">
                -32050
              </code>,
              "Never enters a block. Response includes rule_id and message.",
            ],
            [
              <strong key="u" className="text-amber-200">
                Unsure
              </strong>,
              <code key="c2" className="rounded bg-white/10 px-1 text-xs">
                -32051
              </code>,
              "Referred to the community QA pool. Not auto-included.",
            ],
          ]}
        />
      </section>

      <section className="space-y-3" aria-labelledby="order-heading">
        <h2 id="order-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Evaluation order
        </h2>
        <p className="text-sm text-[var(--text-muted)]">
          First match wins in <code className="rounded bg-white/10 px-1 text-xs">check_contract_deploy_full_with_metadata</code>.
        </p>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-[var(--text-secondary)]">
          {EVALUATION_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>

      <section className="space-y-3" aria-labelledby="hard-heading">
        <h2 id="hard-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Hard rules (Reject)
        </h2>
        <p className="text-sm text-[var(--text-muted)]">
          Necessary for Allow, not always sufficient — Unsure can still fire after these pass.
        </p>
        <RuleTable
          headers={["ID", "rule_id", "Rule", "If it fails"]}
          rows={HARD_RULES.map((r) => [
            r.id,
            <code key={r.id} className="rounded bg-white/10 px-1 text-xs">
              {r.ruleId}
            </code>,
            <span key={`${r.id}-t`}>
              <strong className="text-[var(--text-primary)]">{r.title}.</strong> {r.summary}
            </span>,
            r.outcome,
          ])}
        />
      </section>

      <section className="space-y-3" aria-labelledby="purpose-heading">
        <h2 id="purpose-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Valid purpose categories
        </h2>
        <p className="text-sm text-[var(--text-secondary)]">
          Matching is case-insensitive. Missing purpose is allowed. Meme, community, and entertainment are first-class
          — “no traditional utility” is not a reject.
        </p>
        <ul className="flex flex-wrap gap-2">
          {VALID_PURPOSE_CATEGORIES.map((c) => (
            <li
              key={c}
              className="rounded-full border border-[var(--border-color)] bg-boing-navy-mid/60 px-3 py-1 text-sm text-[var(--text-primary)]"
            >
              {c}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="op-heading">
        <h2 id="op-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Allowed opcodes
        </h2>
        <p className="text-sm text-[var(--text-muted)]">Any other opcode byte is INVALID_OPCODE. PUSH immediates are not whitelist-checked.</p>
        <div className="overflow-x-auto rounded-xl border border-[var(--border-color)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-boing-navy-mid/80 text-[var(--text-muted)]">
              <tr>
                <th className="px-3 py-2 font-medium">Byte</th>
                <th className="px-3 py-2 font-medium">Name</th>
              </tr>
            </thead>
            <tbody>
              {OPCODES.map((op) => (
                <tr key={op.byte} className="border-t border-[var(--border-color)]">
                  <td className="px-3 py-1.5 font-mono text-xs text-network-cyan">{op.byte}</td>
                  <td className="px-3 py-1.5 text-[var(--text-secondary)]">{op.name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="soft-heading">
        <h2 id="soft-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Soft / policy rules (Unsure)
        </h2>
        <RuleTable
          headers={["ID", "Rule", "Outcome"]}
          rows={SOFT_RULES.map((r) => [
            r.id,
            <span key={r.id}>
              <strong className="text-[var(--text-primary)]">{r.title}.</strong> {r.summary}
            </span>,
            r.outcome,
          ])}
        />
      </section>

      <section className="space-y-3" aria-labelledby="content-heading">
        <h2 id="content-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Content-policy matching
        </h2>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-[var(--text-secondary)]">
          <li>Empty blocklist → skip. Names are trimmed and lowercased.</li>
          <li>Terms with spaces or punctuation: substring match (e.g. “kill yourself”).</li>
          <li>Alphanumeric terms of length ≥ 4: substring match (e.g. “shit” matches “ShitCoin”).</li>
          <li>Alphanumeric terms shorter than 4: whole-token match only (“ass” does not match “Classic”).</li>
        </ol>
        <p className="text-sm text-[var(--text-muted)]">
          Content policy does not scan bytecode, purpose text, or off-chain URIs. It only sees deploy-time{" "}
          <code className="rounded bg-white/10 px-1 text-xs">asset_name</code> /{" "}
          <code className="rounded bg-white/10 px-1 text-xs">asset_symbol</code>.
        </p>
        <details className="glass-card p-4">
          <summary className="cursor-pointer font-display text-sm font-semibold text-[var(--text-primary)]">
            Intended English content blocklist ({CONTENT_BLOCKLIST_TERMS.length} terms)
          </summary>
          <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">
            {CONTENT_BLOCKLIST_TERMS.join(", ")}.
          </p>
        </details>
      </section>

      <section className="space-y-3" aria-labelledby="allow-heading">
        <h2 id="allow-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          What is required for Allow
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-[var(--text-secondary)]">
          <li>Every applicable hard rule R1–R10 passes.</li>
          <li>Purpose is omitted, empty, or a valid category.</li>
          <li>Purpose is not in the always-review set.</li>
          <li>If purpose is other, description_hash is at least 4 bytes.</li>
        </ul>
        <p className="text-sm text-[var(--text-muted)]">
          Not required: traditional utility, jump-target proofs, token/NFT ABI layout, off-chain websites, or vulgarity
          inside bytecode.
        </p>
      </section>

      <section className="space-y-3" aria-labelledby="pool-heading">
        <h2 id="pool-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          Community pool (Unsure)
        </h2>
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          {BRAND.reduceMalicious} Reviewers look for phishing, rug-pulls, malware, impersonation, deceptive naming,
          Ponzi patterns, and spam. Meme and experimental work are not rejected as a class. Anyone with a 32-byte
          account may vote Allow, Reject, or Abstain on the public testnet. The deployer cannot vote on their own item.
          Allow and Reject count toward quorum. The public testnet sets a minimum of two votes and requires a two-thirds majority for a decision. Abstentions do not count. If the 300-block review window
          expires without a decision, the result is <strong className="text-[var(--text-primary)]">reject</strong>. The decision stays on the Quality
          Gate page.
        </p>
      </section>

      <section className="space-y-3" aria-labelledby="rpc-heading">
        <h2 id="rpc-heading" className="font-display text-xl font-semibold text-[var(--text-primary)]">
          QA RPC error codes
        </h2>
        <RuleTable
          headers={["Code", "Meaning"]}
          rows={RPC_QA_ERRORS.map((row) => [
            <code key={row.code} className="rounded bg-white/10 px-1 text-xs">
              {row.code}
            </code>,
            row.summary,
          ])}
        />
      </section>
    </article>
  );
}
