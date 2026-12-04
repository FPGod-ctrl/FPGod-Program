import { useEffect, useRef } from 'react';

/**
 * The one search box used on every tab. Press "/" anywhere on the page to jump
 * into it, Esc to clear it. When a query is typed it shows how many of the
 * records match ("3 of 41").
 */
export default function SearchBox({ value, onChange, placeholder = 'Search…', count, total, className = '' }) {
  const ref = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      if (t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '')) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      ref.current?.focus();
      ref.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const typed = value.trim() !== '';
  return (
    <div className={`searchbox ${typed ? 'has-value' : ''} ${className}`}>
      <svg className="searchbox-ico" viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
        <circle cx="8.5" cy="8.5" r="5.75" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M13 13l4.25 4.25" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <input
        ref={ref}
        type="text"
        role="searchbox"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); }
        }}
      />
      {typed && count != null && (
        <span className="searchbox-count" aria-live="polite">
          {count}{total != null ? ` of ${total}` : ''}
        </span>
      )}
      {value ? (
        <button type="button" className="searchbox-clear" aria-label="Clear search" title="Clear (Esc)"
          onClick={() => { onChange(''); ref.current?.focus(); }}>×</button>
      ) : (
        <kbd className="searchbox-key" title="Press / to search">/</kbd>
      )}
    </div>
  );
}
