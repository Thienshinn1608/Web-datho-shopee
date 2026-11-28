'use client';

import {useId,useRef,useState,type FormEvent} from 'react';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import {slugFromName} from '@/lib/commerce/slug';
import styles from './NameSlugFields.module.css';

type NameSlugFieldsProps={
  nameLabel:string;
  nameMaxLength:number;
  slugMaxLength:number;
  initialName?:string;
  initialSlug?:string;
  slugPlaceholder?:string;
  disabled?:boolean;
};

export default function NameSlugFields({nameLabel,nameMaxLength,slugMaxLength,initialName='',initialSlug='',slugPlaceholder,disabled=false}:NameSlugFieldsProps){
  const {t}=usePreferences();
  const slugId=useId();
  const nameInput=useRef<HTMLInputElement>(null);
  const [slug,setSlug]=useState(()=>initialSlug||slugFromName(initialName,slugMaxLength));
  const [autoGenerate,setAutoGenerate]=useState(!initialSlug);
  function updateFromName(event:FormEvent<HTMLInputElement>){
    if(autoGenerate)setSlug(slugFromName(event.currentTarget.value,slugMaxLength));
  }
  function regenerate(){
    setSlug(slugFromName(nameInput.current?.value||'',slugMaxLength));
    setAutoGenerate(true);
  }

  return <>
    <label>{nameLabel}<input ref={nameInput} name="name" required maxLength={nameMaxLength} defaultValue={initialName} disabled={disabled} onInput={updateFromName} onChange={updateFromName}/></label>
    <div className={styles.field}>
      <label htmlFor={slugId}>{t('Đường dẫn ngắn (slug)')}</label>
      <div className={styles.control}>
        <input id={slugId} name="slug" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={slugMaxLength} value={slug} placeholder={slugPlaceholder} disabled={disabled} autoCapitalize="none" spellCheck={false} aria-describedby={slugId+'-hint'} onChange={event=>{setAutoGenerate(event.target.value==='');setSlug(event.target.value);}}/>
        <button type="button" disabled={disabled} aria-controls={slugId} onClick={regenerate}>{t('Tạo từ tên')}</button>
      </div>
      <small id={slugId+'-hint'} className={styles.hint}>{t(autoGenerate?'Tự động tạo từ tên; bạn vẫn có thể chỉnh sửa.':'Đang giữ đường dẫn đã nhập. Chọn Tạo từ tên để tạo lại.')}</small>
    </div>
  </>;
}
