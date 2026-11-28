'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { usePreferences } from './PreferencesProvider';
import { assistantReply, assistantTopic, type AssistantFee, type AssistantProduct, type AssistantReply } from './home-assistant';
import styles from './HomeSupport.module.css';

type ChatMessage = AssistantReply & { id: number; role: 'user' | 'bot' };

/** Conversational storefront guidance using public APIs; never simulates an AI provider. */
export default function HomeSupport({ fees, warrantyFee }: { fees: AssistantFee[]; warrantyFee: number }) {
  const { t, locale } = usePreferences();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const pending = useRef(false);
  const alive = useRef(true);
  const request = useRef<AbortController | null>(null);
  const lastQuestion = useRef('');

  useEffect(() => { alive.current = true; return () => { alive.current = false; request.current?.abort(); }; }, []);
  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => input.current?.focus(), 60);
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [messages, loading, error, open]);

  async function send(question: string, retry = false) {
    const text = question.trim();
    if (pending.current || !text || text.length > 500) return;
    pending.current = true; lastQuestion.current = text;
    setLoading(true); setError(''); setDraft('');
    if (!retry) { const id = ++sequence.current; setMessages(current => [...current, { id, role: 'user', body: text }]); }
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      let products: AssistantProduct[] = [];
      if (assistantTopic(text) === 'catalog') {
        const response = await fetch('/api/products?locale=' + encodeURIComponent(locale), { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('catalog-unavailable');
        const data = await response.json();
        if (!Array.isArray(data.products)) throw new Error('catalog-invalid');
        products = data.products;
      }
      const reply = assistantReply(text, { products, fees, warrantyFee, locale, t });
      if (alive.current) { const id = ++sequence.current; setMessages(current => [...current, { id, role: 'bot', ...reply }]); }
    } catch {
      if (alive.current) setError('Chưa tải được dữ liệu. Vui lòng thử lại hoặc gửi yêu cầu hỗ trợ.');
    } finally {
      window.clearTimeout(timeout); pending.current = false;
      if (alive.current) { setLoading(false); input.current?.focus(); }
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void send(draft); }
  function close() { setOpen(false); trigger.current?.focus(); }

  return (
    <div className={styles.widget}>
      <div
        id="home-support-panel"
        role="dialog"
        aria-labelledby="home-support-title"
        aria-hidden={!open}
        inert={!open ? true : undefined}
        ref={panel}
        className={styles.panel + (open ? ' ' + styles.panelOpen : '')}
      >
        <div className={styles.heading}>
          <span className={styles.botMark} aria-hidden="true">
            <BotIcon />
            <span className={styles.onlineDot} />
          </span>
          <div className={styles.headingCopy}>
            <h2 id="home-support-title">{t('Trợ lý ThienStore')}</h2>
            <p>{t('Hỗ trợ nhanh • Phản hồi tức thì')}</p>
          </div>
          <button type="button" className={styles.closeBtn} onClick={close} aria-label={t('Đóng hỗ trợ')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div ref={log} className={styles.conversation} role="log" aria-label={t('Cuộc trò chuyện')} aria-live="polite" aria-relevant="additions text" aria-busy={loading}>
          <div className={styles.botBubble}>
            <p>{t('Chào bạn! Tôi có thể giúp tìm tài khoản, xem phí đặt hộ Shopee và hướng dẫn theo dõi đơn hàng. Bạn cần hỗ trợ gì?')}</p>
          </div>
          {messages.map(message => (
            <div key={message.id} className={message.role === 'user' ? styles.userBubble : styles.botBubble}>
              <span className={styles.srOnly}>{t(message.role === 'user' ? 'Bạn' : 'Trợ lý ThienStore')}: </span>
              <p>{message.body}</p>
              {message.links?.map(link => (
                <Link key={link.href} href={link.href} onClick={close}>
                  <span>{link.label}</span>
                  <span aria-hidden="true">↗</span>
                </Link>
              ))}
            </div>
          ))}
          {loading && (
            <div className={styles.typingBubble} role="status" aria-label={t('Đang trả lời…')}>
              <span /><span /><span />
            </div>
          )}
          {error && (
            <div className={styles.error} role="alert">
              <p>{t(error)}</p>
              <div>
                <button type="button" onClick={() => void send(lastQuestion.current, true)}>{t('Thử lại')}</button>
                <Link href="/ho-tro" onClick={close}>{t('Gửi yêu cầu hỗ trợ')}</Link>
              </div>
            </div>
          )}
        </div>

        {!messages.length && (
          <div className={styles.suggestions}>
            {['Tìm tài khoản', 'Phí đặt hộ Shopee', 'Theo dõi đơn hàng'].map(suggestion => (
              <button type="button" key={suggestion} disabled={loading} onClick={() => void send(t(suggestion))}>
                {t(suggestion)}
              </button>
            ))}
          </div>
        )}

        <form className={styles.composer} onSubmit={submit}>
          <div className={styles.composerBox}>
            <label className={styles.srOnly} htmlFor="home-chat-message">{t('Tin nhắn cho trợ lý')}</label>
            <input
              id="home-chat-message"
              ref={input}
              value={draft}
              onChange={event => setDraft(event.target.value)}
              placeholder={t('Nhập câu hỏi của bạn…')}
              maxLength={500}
              autoComplete="off"
              disabled={loading}
            />
            <button type="submit" disabled={loading || !draft.trim()} aria-label={t('Gửi tin nhắn')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m22 2-7 20-4-9L2 9 22 2ZM11 13 22 2" />
              </svg>
            </button>
          </div>
        </form>
        <p className={styles.privacy}>{t('Không gửi mật khẩu hoặc mã OTP trong chat.')}</p>
      </div>

      <button
        type="button"
        ref={trigger}
        className={styles.trigger + (open ? ' ' + styles.triggerOpen : '')}
        aria-label={t(open ? 'Đóng hỗ trợ' : 'Mở hỗ trợ')}
        aria-expanded={open}
        aria-controls="home-support-panel"
        onClick={() => setOpen(!open)}
      >
        <span className={styles.triggerIconWrap} aria-hidden="true">
          <svg className={styles.chatIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-3 2 2.3-6A8.5 8.5 0 1 1 21 11.5Z" />
            <path d="M8 11.5h.01M12 11.5h.01M16 11.5h.01" />
          </svg>
          <svg className={styles.closeIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </span>
        <span className={styles.triggerLabel}>{t('Chat hỗ trợ')}</span>
        <span className={styles.triggerDot} aria-hidden="true" />
      </button>
    </div>
  );
}

function BotIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="7" width="16" height="13" rx="4" />
      <path d="M12 3v4M2 12v4m20-4v4m-14 0h8" />
      <circle cx="9" cy="12" r=".8" fill="currentColor" />
      <circle cx="15" cy="12" r=".8" fill="currentColor" />
    </svg>
  );
}
