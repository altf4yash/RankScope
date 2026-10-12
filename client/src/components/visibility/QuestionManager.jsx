import { useState } from 'react';
import { Loader2, Plus, Sparkles, TrendingUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Adding questions to track. Suggestions are always reviewed before they are added: every tracked
 * question is asked again on each sweep, so a vague one is a recurring cost that measures nothing.
 */
export function QuestionManager({ siteId, categories = [], onAdded, onClose }) {
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const [suggestions, setSuggestions] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [loading, setLoading] = useState(null);

  const suggest = async (from) => {
    setLoading(from);
    try {
      const list = await api.visibilitySuggestions(siteId, from);
      setSuggestions(list);
      setSelected(new Set(list.map((item) => item.query)));
      if (!list.length) toast.info(from === 'gsc' ? 'No non-brand Search Console queries to import yet' : 'No new suggestions');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(null);
    }
  };

  const add = async (questions) => {
    if (!questions.length) return;
    setLoading('add');
    try {
      const { added, skipped } = await api.addVisibilityQuestions(siteId, questions);
      toast.success(`Tracking ${added.length} new question${added.length === 1 ? '' : 's'}${skipped ? ` (${skipped} already tracked)` : ''}`);
      setText('');
      setSuggestions(null);
      onAdded?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(null);
    }
  };

  const typed = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((query) => ({ query, category: category || null, source: 'manual' }));

  return (
    <Panel className="mb-4">
      <PanelHeader
        info="Questions your customers ask AI assistants. Each sweep asks every one, so keep them real and specific."
        title="Add questions"
        description="Phrase them the way a customer would ask ChatGPT or Perplexity"
        actions={
          <Button size="icon" variant="ghost" className="size-7" onClick={onClose} aria-label="Close">
            <X className="size-3.5" />
          </Button>
        }
      />
      <div className="grid gap-4 p-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={'One question per line, e.g.\nbest pet insurance for a labrador in india'}
            rows={5}
            className="text-[13px]"
          />
          <div className="flex flex-wrap items-center gap-2">
            {categories.length > 0 && (
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className="h-8 rounded-md border bg-background px-2 text-[13px]"
                aria-label="Category"
              >
                <option value="">No category</option>
                {categories.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            <Button size="sm" className="h-8" needs="write" disabled={!typed.length || loading === 'add'} onClick={() => add(typed)}>
              <Plus className="size-3.5" /> Add {typed.length || ''}
            </Button>
          </div>
        </div>

        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="h-8" needs="write" disabled={loading != null} onClick={() => suggest('ai')}>
              {loading === 'ai' ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />} Suggest from site profile
            </Button>
            <Button size="sm" variant="outline" className="h-8" needs="write" disabled={loading != null} onClick={() => suggest('gsc')}>
              {loading === 'gsc' ? <Loader2 className="size-3.5 animate-spin" /> : <TrendingUp className="size-3.5" />} From Search Console
            </Button>
          </div>
          {suggestions?.length > 0 && (
            <>
              <ul className="max-h-64 divide-y overflow-y-auto rounded-md border text-[13px]">
                {suggestions.map((item) => {
                  const on = selected.has(item.query);
                  return (
                    <li key={item.query}>
                      <label className={cn('flex cursor-pointer items-start gap-2 px-3 py-1.5', !on && 'text-muted-foreground')}>
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={on}
                          onChange={() =>
                            setSelected((current) => {
                              const next = new Set(current);
                              if (next.has(item.query)) next.delete(item.query);
                              else next.add(item.query);
                              return next;
                            })
                          }
                        />
                        <span className="min-w-0 flex-1">
                          {item.query}
                          <span className="ml-2 text-xs text-muted-foreground">{[item.category, item.intent, item.note].filter(Boolean).join(' · ')}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <Button
                size="sm"
                className="h-8"
                needs="write"
                disabled={!selected.size || loading === 'add'}
                onClick={() => add(suggestions.filter((item) => selected.has(item.query)))}
              >
                <Plus className="size-3.5" /> Track {selected.size} selected
              </Button>
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}
