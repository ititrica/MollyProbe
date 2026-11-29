import { useState } from 'react';
import { Card } from 'panelui-web/card';
import { Field } from 'panelui-web/field';
import { Input } from 'panelui-web/input';
import { Button } from 'panelui-web/button';
import { Alert } from 'panelui-web/alert';
import { t } from '../lib/i18n';

export interface PasswordChange { currentPassword:string; newPassword:string; confirmPassword:string }
export function AdminPasswordForm({busy,onSubmit}:{busy:boolean;onSubmit:(values:PasswordChange)=>Promise<void>}) {
  const [values,setValues]=useState<PasswordChange>({currentPassword:'',newPassword:'',confirmPassword:''});
  const [error,setError]=useState('');
  async function submit() {
    setError('');
    if(values.newPassword!==values.confirmPassword){setError('两次输入的新密码不一致。');return;}
    try{await onSubmit(values);}catch(failure){setError(failure instanceof Error?failure.message:'请求未完成，请稍后重试。');}
  }
  return <Card className="max-w-2xl overflow-hidden">
    <form onSubmit={event=>{event.preventDefault();void submit();}}>
      <Card.Header className="border-b border-border pb-4">
        <Card.Title as="h2" className="text-base">{t('修改密码')}</Card.Title>
      </Card.Header>
      <Card.Content className="space-y-5 pt-6">
        {([
          {name:'currentPassword',label:'当前密码',autocomplete:'current-password'},
          {name:'newPassword',label:'新密码',autocomplete:'new-password'},
          {name:'confirmPassword',label:'确认新密码',autocomplete:'new-password'},
        ] as const).map(field=><Field key={field.name} name={field.name}>
          <Field.Label>{t(field.label)}</Field.Label>
          <Input id={field.name} type="password" size="md" autoComplete={field.autocomplete}
            required minLength={field.name==='currentPassword'?1:16} maxLength={256} disabled={busy}
            value={values[field.name]} onChange={event=>setValues({...values,[field.name]:event.target.value})} />
        </Field>)}
        <p className="text-xs text-muted-foreground">{t('新密码至少 16 位，修改后所有管理员需重新登录。')}</p>
        {error&&<Alert variant="plain" tone="destructive"><Alert.Icon/><Alert.Description>{t(error)}</Alert.Description></Alert>}
      </Card.Content>
      <Card.Footer variant="panel">
        <Button type="submit" loading={busy} disabled={busy} className="font-semibold">{t('保存新密码')}</Button>
      </Card.Footer>
    </form>
  </Card>;
}
