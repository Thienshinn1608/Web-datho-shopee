'use client';

import { adminPermissions, permissionGroups, type AdminPermission } from '@/lib/admin/rbac';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './staff.module.css';

export default function RolePermissionsEditor({ value, onChange, disabled }: { value: AdminPermission[]; onChange: (permissions: AdminPermission[]) => void; disabled: boolean }) {
  const { t } = usePreferences();
  const allSelected = adminPermissions.every(permission => value.includes(permission));
  return <div className={styles.permissionEditor}>
    <div className={styles.permissionToolbar}>
      <label className={styles.permissionCheckbox}>
        <input type="checkbox" disabled={disabled} checked={allSelected} ref={element => { if (element) element.indeterminate = value.length > 0 && !allSelected; }} onChange={event => onChange(event.currentTarget.checked ? [...adminPermissions] : [])} />
        <span>{t('Chọn tất cả quyền')}</span>
      </label>
      <output aria-live="polite">{value.length}/{adminPermissions.length} {t('quyền đã chọn')}</output>
    </div>
    <div className={styles.permissionEditorGrid}>
      {permissionGroups.map(group => <fieldset key={group.label} disabled={disabled}>
        <legend>{t(group.label)}</legend>
        {group.permissions.map(permission => <label className={styles.permissionCheckbox} key={permission.key}>
          <input type="checkbox" checked={value.includes(permission.key)} onChange={event => onChange(event.currentTarget.checked ? [...value, permission.key] : value.filter(key => key !== permission.key))} />
          <span>{t(permission.label)}</span>
        </label>)}
      </fieldset>)}
    </div>
  </div>;
}
