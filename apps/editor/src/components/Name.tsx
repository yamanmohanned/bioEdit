import { aliasOf } from '../alias';

/**
 * A record name or file name as the interface shows it. Text in another script appears as a stable English alias with a
 * visible "alias" flag; the stored name is never changed.
 */
export function Name({ text }: { text: string }) {
  const a = aliasOf(text);
  return (
    <>
      <span className="nm">{a.text}</span>
      {a.aliased && <span className="alias-flag" title="English alias. The stored name is unchanged and is exported exactly as it was.">alias</span>}
    </>
  );
}
