import { Check, Languages } from 'lucide-react';
import { Button } from 'panelui-web/button';
import { Menu } from 'panelui-web/menu';
import { languageNames, setLanguage, t, useLanguage, type Language } from '../lib/i18n';
export function LanguageMenu(){
  const language=useLanguage();
  return <Menu modal={false}>
    <Menu.Trigger render={<Button type="button" variant="ghost" className="language-toggle"/>} aria-label={t('语言')} title={t('语言')}><Languages size={20} aria-hidden="true"/></Menu.Trigger>
    <Menu.Content align="end" sideOffset={5} className="language-menu">
      {(Object.keys(languageNames) as Language[]).map(code=><Menu.Item key={code} onClick={()=>setLanguage(code)} aria-current={language===code?'true':undefined}>
        <span lang={code} className="flex-1">{languageNames[code]}</span>{language===code&&<Check size={14} aria-hidden="true"/>}
      </Menu.Item>)}
    </Menu.Content>
  </Menu>;
}
