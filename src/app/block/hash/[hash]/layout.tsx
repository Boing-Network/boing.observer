import type { Metadata } from "next";
import { Suspense } from "react";
import { SITE_URL } from "@/lib/constants";
import { fetchBlockFactsByHash } from "@/lib/seo-facts";
import { SeoFactsSection } from "@/components/seo-facts-section";
import { buildBreadcrumbJsonLd, toSafeJsonScript } from "@/lib/breadcrumb-jsonld";

type Props = {
  params: Promise<{ hash: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { hash } = await params;
  const seo = await fetchBlockFactsByHash(hash);
  const shortHash = hash.length > 16 ? `${hash.slice(0, 16)}...` : hash;
  const title = `Block ${shortHash}`;
  const description = `View block by hash ${shortHash} on Boing Network. See block details and transactions.`;
  const desc = seo?.summary ?? description;
  return {
    title,
    description: desc,
    openGraph: { title, description: desc },
    twitter: { title, description: desc },
    // A block's primary URL is by height; when the hash resolves, point Google there instead of keeping two copies.
    alternates: { canonical: seo?.canonicalPath ? `${SITE_URL}${seo.canonicalPath}` : `${SITE_URL}/block/hash/${hash}` },
  };
}

export default async function BlockHashLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ hash: string }>;
}) {
  const { hash } = await params;
  const shortHash = hash.length > 16 ? `${hash.slice(0, 16)}...` : hash;
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: "Home", url: SITE_URL },
    { name: `Block ${shortHash}`, url: `${SITE_URL}/block/hash/${hash}` },
  ]);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toSafeJsonScript(breadcrumb) }}
      />
      {children}
      <Suspense fallback={null}>
        <SeoFactsAsync hash={hash} />
      </Suspense>
    </>
  );
}

async function SeoFactsAsync({ hash }: { hash: string }) {
  return <SeoFactsSection facts={await fetchBlockFactsByHash(hash)} />;
}
