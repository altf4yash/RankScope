import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Bot, FileSearch, PenLine, Telescope } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

const FEATURES = {
  seo: {
    phase: 2,
    icon: FileSearch,
    title: 'SEO Audit',
    description: 'Automated SEO analysis with 20+ rule-based checks, keyword analysis and per-page scores.',
    points: ['Issues prioritized as high / medium / low', 'Keyword density & placement', 'Page and site scores'],
  },
  'aeo-geo': {
    phase: 3,
    icon: Telescope,
    title: 'AEO & GEO',
    description: 'Readiness for AI answer engines and generative search citations.',
    points: ['FAQ & featured snippet checks', 'Authority, citability & freshness', 'Separate AEO and GEO scores'],
  },
  'ai-insights': {
    phase: 4,
    icon: Bot,
    title: 'AI Insights',
    description: 'An AI agent that turns crawl data into an executive summary and action plan.',
    points: ['Executive summary', 'Quick wins vs strategic tasks', 'Graceful rule-based fallback'],
  },
  content: {
    phase: 5,
    icon: PenLine,
    title: 'Content Studio',
    description: 'Generate SEO/AEO/GEO-optimized content from a topic and keywords.',
    points: ['LinkedIn posts', 'YouTube scripts', 'Blog articles & content optimization'],
  },
};

export function ComingSoonPage() {
  const { feature } = useParams();
  const info = FEATURES[feature] ?? FEATURES.seo;
  const Icon = info.icon;

  return (
    <div className="mx-auto max-w-xl pt-10">
      <Card>
        <CardContent className="p-8 text-center">
          <div className="mx-auto mb-5 flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Icon className="size-6" />
          </div>
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
            Coming in Phase {info.phase}
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">{info.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{info.description}</p>
          <ul className="mx-auto mt-6 max-w-xs space-y-2 text-left text-sm">
            {info.points.map((point) => (
              <li key={point} className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-primary" />
                {point}
              </li>
            ))}
          </ul>
          <Button variant="outline" className="mt-8" asChild>
            <Link to="/">
              <ArrowLeft /> Back to dashboard
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
