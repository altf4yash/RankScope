import { Code2, FileCode2, Heading, Image, Link2, Lock, Map as MapIcon, Tags, Type } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CrawlForm } from '@/components/crawl/CrawlForm';
import { PageHeader } from '@/components/shared';

const EXTRACTED = [
  { icon: Tags, label: 'Meta tags', detail: 'Title, description, canonical, robots, Open Graph, Twitter' },
  { icon: Heading, label: 'Headings', detail: 'Full H1–H6 outline in document order' },
  { icon: Type, label: 'Content', detail: 'Word count, paragraphs, reading time, text ratio' },
  { icon: Image, label: 'Images', detail: 'Sources, alt text, dimensions, lazy loading' },
  { icon: Link2, label: 'Links', detail: 'Internal vs external, nofollow, anchor text' },
  { icon: Code2, label: 'Structured data', detail: 'JSON-LD, Microdata and RDFa schema types' },
  { icon: Lock, label: 'HTTPS', detail: 'Certificate, HTTP→HTTPS redirect, HSTS' },
  { icon: FileCode2, label: 'robots.txt', detail: 'Presence, rules and declared sitemaps' },
  { icon: MapIcon, label: 'XML sitemap', detail: 'Discovery, type and listed URLs' },
];

export function NewCrawlPage() {
  return (
    <>
      <PageHeader title="New crawl" description="Configure a crawl for a single page or an entire website." />

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <Card>
          <CardContent className="p-6">
            <CrawlForm />
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>What gets extracted</CardTitle>
            <CardDescription>Collected for every crawled page</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {EXTRACTED.map(({ icon: Icon, label, detail }) => (
              <div key={label} className="flex gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-4" />
                </div>
                <div>
                  <div className="text-sm font-medium">{label}</div>
                  <div className="text-xs text-muted-foreground">{detail}</div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
