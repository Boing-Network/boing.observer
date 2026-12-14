import type { Metadata } from "next";
import { Suspense } from "react";
import { SITE_URL } from "@/lib/constants";
import { fetchBlockFactsByHeight } from "@/lib/seo-facts";
import { SeoFactsSection } from "@/components/seo-facts-section";
import { buildBreadcrumbJsonLd, toSafeJsonScript } from "@/lib/breadcrumb-jsonld";

type Props = {
  params: Promise<{ height: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { height } = await params;
  const seo = await fetchBlockFactsByHeight(height);
  const title = `Block #${height}`;
  const description = `View block ${height} on Boing Network. See block header, transactions, proposer, and more.`;
  const desc = seo?.summary ?? description;
  return {
    title,
    description: desc,
    openGraph: { title, description: desc },
    twitter: { title, description: desc },
    alternates: { canonical: `${SITE_URL}/block/${height}` },
  };
}

export default async function BlockLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ height: string }>;
}) {
  const { height } = await params;
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: "Home", url: SITE_URL },
    { name: `Block #${height}`, url: `${SITE_URL}/block/${height}` },
  ]);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toSafeJsonScript(breadcrumb) }}
      />
      {children}
      <Suspense fallback={null}>
        <SeoFactsAsync height={height} />
      </Suspense>
    </>
  );
}

async function SeoFactsAsync({ height }: { height: string }) {
  return <SeoFactsSection facts={await fetchBlockFactsByHeight(height)} />;
}
