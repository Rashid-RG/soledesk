import React, { createContext, useContext, useEffect, useState } from 'react';
import messages from './messages.json';

type Language = 'en' | 'si' | 'ta';
const key = 'soledesk.ui.language';
export function readLanguage(): Language {
  try {
    const value = localStorage.getItem(key);
    if (value === 'si' || value === 'ta') return value;
  } catch { /* Storage can be restricted on the setup screen. */ }
  return 'en';
}

export function translate(language: Language, label: string) {
  if (language === 'en' || !Object.hasOwn(messages, label)) return label;
  return messages[label as keyof typeof messages][language === 'si' ? 0 : 1] || label;
}

const Context = createContext({
  language: 'en' as Language,
  choose: (_value: Language) => {},
  tr: (label: string) => label,
});

export function LanguageProvider({children}: {children: React.ReactNode}) {
  const [language, choose] = useState<Language>(readLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    try { localStorage.setItem(key, language); } catch { /* Session only */ }
  }, [language]);
  return <Context.Provider value={{language, choose, tr: label => translate(language, label)}}>
    {children}
  </Context.Provider>;
}

export const useLanguage = () => useContext(Context);

export function LanguagePicker() {
  const {language, choose} = useLanguage();
  return <select className="language-picker" aria-label="Language / භාෂාව / மொழி"
    value={language} onChange={event => {
      choose(event.currentTarget.value as Language);
      // Return number keys to the PIN pad and barcode listener after a selection.
      event.currentTarget.blur();
    }}>
    <option value="en" lang="en">English</option>
    <option value="si" lang="si">සිංහල</option>
    <option value="ta" lang="ta">தமிழ்</option>
  </select>;
}
