'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './OtpInput.module.css';

type OtpInputProps = {
  id: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  'aria-describedby'?: string;
};

export default function OtpInput(props: OtpInputProps) {
  const { t } = usePreferences();
  return <input
    {...props}
    name="code"
    className={styles.input}
    type="text"
    inputMode="numeric"
    autoComplete="one-time-code"
    pattern="[0-9]{6}"
    minLength={6}
    maxLength={6}
    dir="ltr"
    placeholder={t('Nhập mã xác minh 6 số')}
    onInput={event => {
      const input = event.currentTarget;
      input.value = input.value.replace(/[^0-9]/g, '').slice(0, 6);
    }}
    onPaste={event => {
      event.preventDefault();
      const input = event.currentTarget;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      const available = 6 - (input.value.length - (end - start));
      const digits = event.clipboardData.getData('text').replace(/[^0-9]/g, '').slice(0, available);
      input.value = input.value.slice(0, start) + digits + input.value.slice(end);
      input.setSelectionRange(start + digits.length, start + digits.length);
    }}
  />;
}
