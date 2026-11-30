import React from 'react';
import { AlertTriangle, Bell, CheckCircle2, Copy, Info, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { formatINR } from '../utils/formatters';

export default function NotificationsDrawer({
  isOpen,
  onClose,
  notifications = [],
  onNavigate,
  onRecordPayment,
  onCopyReminder,
}) {
  const { t } = useI18n();
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl dark:bg-[#0F1F18] dark:text-emerald-50">
        <div className="flex items-center justify-between border-b border-emerald-100 px-5 py-4 dark:border-emerald-900/60">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E8F7F0] text-[#0D5C3E] dark:bg-emerald-900/50 dark:text-emerald-300">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold">{t('notifications.title')}</h3>
              <p className="text-xs text-slate-500 dark:text-emerald-200/70">
                {t('notifications.activeCount', { count: notifications.length })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-emerald-900/40"
            aria-label="Close notifications"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {notifications.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-emerald-200 p-8 text-center text-sm text-slate-500 dark:border-emerald-800">
              Everything looks clear! No pending reminders right now.
            </div>
          ) : (
            notifications.map((n) => {
              const tone =
                n.severity === 'critical'
                  ? 'border-red-200 bg-red-50/70 dark:border-red-900/60 dark:bg-red-950/30'
                  : n.severity === 'warning'
                    ? 'border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/30'
                    : n.severity === 'success'
                      ? 'border-emerald-200 bg-[#E8F7F0]/70 dark:border-emerald-800 dark:bg-emerald-950/40'
                      : 'border-slate-200 bg-slate-50 dark:border-emerald-900/60 dark:bg-emerald-950/20';

              const Icon =
                n.severity === 'critical' || n.severity === 'warning'
                  ? AlertTriangle
                  : n.severity === 'success'
                    ? CheckCircle2
                    : Info;

              return (
                <div key={n.id} className={`rounded-2xl border p-4 ${tone}`}>
                  <div className="flex items-start gap-3">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#0D5C3E] dark:text-emerald-300" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold">{n.title}</p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-emerald-100/80">
                        {n.message}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {n.type === 'UDHAAR_REMINDER' && n.customer_id && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onRecordPayment?.(n.customer_id);
                              }}
                              className="rounded-lg bg-[#0D5C3E] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#09422C]"
                            >
                              Record Payment
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onCopyReminder?.(
                                  `Namaste ${n.customer_name}, aapka ${formatINR(n.amount)} udhaar baki hai. Kripya payment kar dein. Dhanyavaad!`,
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
                            >
                              <Copy className="h-3 w-3" />
                              Copy Reminder
                            </button>
                          </>
                        )}
                        {n.type !== 'UDHAAR_REMINDER' && n.target_tab && (
                          <button
                            type="button"
                            onClick={() => {
                              onNavigate?.(n.target_tab);
                              onClose();
                            }}
                            className="rounded-lg bg-[#0D5C3E] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#09422C]"
                          >
                            {n.action_label || 'Open'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
