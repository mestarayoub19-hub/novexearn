import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, ExternalLink, ListChecks, Send, Smartphone, ThumbsUp, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/ctx';
import { errMsg } from '../lib/errors';
import { fmtDate, money } from '../lib/format';
import { haptic } from '../lib/telegram';
import { Badge, Button, Card, Empty, Field, PageHead, Section, Segmented, Sheet, Spinner, cx } from '../components/ui';

interface Submission {
  id: number;
  taskId: number;
  status: 'pending' | 'approved' | 'rejected';
  proofText: string | null;
  proofUrl: string | null;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

interface TaskItem {
  id: number;
  type: 'app' | 'social';
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
  proofHintAr: string;
  proofHintEn: string;
  reward: number;
  isDemo: boolean;
  active: boolean;
  sort: number;
  submission: Submission | null;
}

interface MySubmission extends Submission {
  taskTitleAr: string;
  taskTitleEn: string;
  taskType: string;
  reward: number;
}

export function StatusBadge({ status, t }: { status: string; t: (k: string) => string }) {
  if (status === 'approved') {
    return (
      <Badge tone="green" icon={<CheckCircle2 className="h-3 w-3" />}>
        {t('tasks.tagApproved')}
      </Badge>
    );
  }
  if (status === 'rejected') {
    return (
      <Badge tone="red" icon={<XCircle className="h-3 w-3" />}>
        {t('tasks.tagRejected')}
      </Badge>
    );
  }
  return (
    <Badge tone="amber" icon={<Clock className="h-3 w-3" />}>
      {t('tasks.tagPending')}
    </Badge>
  );
}

export default function Tasks() {
  const { t, loc, lang, refreshMe, toast } = useApp();
  const [tab, setTab] = useState<'market' | 'mine'>('market');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [subs, setSubs] = useState<MySubmission[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [selected, setSelected] = useState<TaskItem | null>(null);
  const [proofText, setProofText] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [sending, setSending] = useState(false);

  const loadTasks = useCallback(async () => {
    try {
      const res = await api<{ tasks: TaskItem[] }>('/api/tasks');
      setTasks(Array.isArray(res.tasks) ? res.tasks : []);
    } catch (e) {
      toast('error', errMsg(e, lang));
    } finally {
      setLoading(false);
    }
  }, [lang, toast]);

  const loadSubs = useCallback(async () => {
    setLoadingSubs(true);
    try {
      const res = await api<{ submissions: MySubmission[] }>('/api/submissions');
      setSubs(Array.isArray(res.submissions) ? res.submissions : []);
    } catch (e) {
      toast('error', errMsg(e, lang));
    } finally {
      setLoadingSubs(false);
    }
  }, [lang, toast]);

  useEffect(() => {
    loadTasks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (tab === 'mine') loadSubs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const pendingCount = useMemo(() => subs.filter((s) => s.status === 'pending').length, [subs]);

  function openSubmit(task: TaskItem) {
    setSelected(task);
    setProofText('');
    setProofUrl('');
  }

  async function submitProof() {
    if (!selected || sending) return;
    if (!proofText.trim() && !proofUrl.trim()) {
      toast('error', t('tasks.proofRequired'));
      return;
    }
    setSending(true);
    try {
      await api(`/api/tasks/${selected.id}/submit`, {
        method: 'POST',
        body: { proofText: proofText.trim(), proofUrl: proofUrl.trim() },
      });
      haptic('success');
      toast('success', t('tasks.submitSuccess'));
      setSelected(null);
      await loadTasks();
      refreshMe(true);
      loadSubs();
    } catch (e) {
      haptic('error');
      toast('error', errMsg(e, lang));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHead
        title={t('tasks.title')}
        subtitle={t('tasks.subtitle')}
        right={
          pendingCount > 0 ? (
            <Badge tone="amber" icon={<Clock className="h-3 w-3" />}>
              {pendingCount}
            </Badge>
          ) : undefined
        }
      />

      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'market', label: t('tasks.available') },
          { value: 'mine', label: t('tasks.mySubmissions') },
        ]}
      />

      {tab === 'market' ? (
        loading ? (
          <Spinner />
        ) : tasks.length === 0 ? (
          <Empty icon={<ListChecks className="h-5 w-5" />} title={t('tasks.noTasks')} text={t('tasks.noTasksHint')} />
        ) : (
          <Section title={t('tasks.chooseTask')}>
            <div className="space-y-3">
              {tasks.map((task) => {
                const sub = task.submission;
                const status = sub?.status || null;
                const locked = status === 'pending' || status === 'approved';
                const TypeIcon = task.type === 'app' ? Smartphone : ThumbsUp;
                return (
                  <Card key={task.id} className="space-y-3">
                    <div className="flex items-start gap-3">
                      <div
                        className={cx(
                          'grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white shadow-lg',
                          task.type === 'app'
                            ? 'bg-gradient-to-br from-neon-500 to-electric-500'
                            : 'bg-gradient-to-br from-electric-600 to-electric-400',
                        )}
                      >
                        <TypeIcon className="h-5.5 w-5.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-extrabold leading-snug text-white">{loc(task.titleAr, task.titleEn)}</h3>
                          {task.isDemo ? <Badge tone="amber">{t('common.demoData')}</Badge> : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge tone={task.type === 'app' ? 'cyan' : 'purple'}>
                            {task.type === 'app' ? t('tasks.typeApp') : t('tasks.typeSocial')}
                          </Badge>
                          {status ? <StatusBadge status={status} t={t} /> : null}
                        </div>
                      </div>
                      <div className="shrink-0 text-end">
                        <p className="text-base font-black text-gradient-gold tabular-nums">{money(task.reward)}</p>
                        <p className="text-[10px] font-semibold text-slate-400">{t('tasks.reward')}</p>
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-300">{loc(task.descAr, task.descEn)}</p>

                    {status === 'rejected' && sub?.reviewNote ? (
                      <div className="rounded-2xl border border-rose-400/25 bg-rose-400/[0.07] px-3 py-2.5">
                        <p className="text-[11px] font-bold text-rose-300">{t('tasks.reviewNote')}</p>
                        <p className="mt-1 text-xs leading-relaxed text-slate-300">{sub.reviewNote}</p>
                        <p className="mt-1.5 text-[10px] text-slate-400">{t('tasks.rejectedHint')}</p>
                      </div>
                    ) : null}

                    {locked ? (
                      <Button full variant={status === 'approved' ? 'success' : 'ghost'} disabled icon={status === 'approved' ? <CheckCircle2 className="h-4 w-4" /> : <Clock className="h-4 w-4" />}>
                        {status === 'approved' ? t('tasks.tagApproved') : t('tasks.submitted')}
                      </Button>
                    ) : (
                      <Button full onClick={() => openSubmit(task)} icon={<Send className="h-4 w-4" />}>
                        {status === 'rejected' ? t('tasks.submitProof') : t('tasks.submitProof')}
                      </Button>
                    )}
                  </Card>
                );
              })}
            </div>
          </Section>
        )
      ) : loadingSubs && subs.length === 0 ? (
        <Spinner />
      ) : subs.length === 0 ? (
        <Empty icon={<Send className="h-5 w-5" />} title={t('tasks.noSubmissions')} text={t('tasks.noSubmissionsHint')} />
      ) : (
        <Section title={t('tasks.mySubmissions')}>
          <div className="space-y-3">
            {subs.map((s) => (
              <Card key={s.id} className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-extrabold text-white">{loc(s.taskTitleAr, s.taskTitleEn)}</h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {t('tasks.submitted')} {fmtDate(s.createdAt, lang)}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p className="text-sm font-black text-gradient-gold tabular-nums">{money(s.reward)}</p>
                    <div className="mt-1">
                      <StatusBadge status={s.status} t={t} />
                    </div>
                  </div>
                </div>
                {s.proofText ? (
                  <p className="rounded-xl bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-slate-300">{s.proofText}</p>
                ) : null}
                {s.proofUrl ? (
                  <a
                    href={s.proofUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1.5 truncate text-[11px] font-semibold text-electric-300"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{s.proofUrl}</span>
                  </a>
                ) : null}
                {s.reviewNote ? (
                  <p
                    className={cx(
                      'rounded-xl px-3 py-2 text-[11px] leading-relaxed',
                      s.status === 'rejected' ? 'bg-rose-400/10 text-rose-300' : 'bg-mint-500/10 text-mint-400',
                    )}
                  >
                    {t('tasks.reviewNote')}: {s.reviewNote}
                  </p>
                ) : null}
              </Card>
            ))}
          </div>
        </Section>
      )}

      {/* Proof submission sheet */}
      <Sheet
        open={Boolean(selected)}
        onClose={() => (sending ? undefined : setSelected(null))}
        title={t('tasks.proofTitle')}
        footer={
          <Button full loading={sending} onClick={submitProof} icon={<Send className="h-4 w-4" />}>
            {sending ? t('common.sending') : t('tasks.submitProof')}
          </Button>
        }
      >
        {selected ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-white/[0.04] px-3 py-2.5">
              <p className="text-sm font-extrabold text-white">{loc(selected.titleAr, selected.titleEn)}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{loc(selected.descAr, selected.descEn)}</p>
              <div className="mt-2 flex items-center justify-between">
                <Badge tone={selected.type === 'app' ? 'cyan' : 'purple'}>
                  {selected.type === 'app' ? t('tasks.typeApp') : t('tasks.typeSocial')}
                </Badge>
                <span className="text-sm font-black text-gradient-gold tabular-nums">{money(selected.reward)}</span>
              </div>
            </div>

            {selected.proofHintAr || selected.proofHintEn ? (
              <p className="rounded-2xl border border-electric-500/25 bg-electric-500/[0.08] px-3 py-2.5 text-[11px] leading-relaxed text-electric-200">
                <span className="font-bold">{t('tasks.hint')}: </span>
                {loc(selected.proofHintAr, selected.proofHintEn)}
              </p>
            ) : null}

            <Field label={t('tasks.proofTextLabel')} hint={t('tasks.proofHint')}>
              <textarea
                className="input min-h-[92px] resize-none"
                placeholder={t('tasks.proofTextPh')}
                value={proofText}
                onChange={(e) => setProofText(e.target.value)}
                maxLength={1000}
                dir={lang === 'ar' ? 'rtl' : 'ltr'}
              />
            </Field>
            <Field label={t('tasks.proofUrlLabel')}>
              <input
                className="input"
                inputMode="url"
                dir="ltr"
                placeholder={t('tasks.proofUrlPh')}
                value={proofUrl}
                onChange={(e) => setProofUrl(e.target.value)}
                maxLength={500}
              />
            </Field>
            <p className="text-[10px] leading-relaxed text-slate-500">{t('tasks.rewardNote')}</p>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
