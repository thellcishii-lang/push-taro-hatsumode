'use client';

// components/AdsEnabledToggle.tsx
// 広告のオン/オフ切り替え。小さいチェックボックスだけでは保存後に
// オンだかオフだか分からないという指摘（2026-12-11）を受け、スイッチの
// 形と「オン／オフ」の文字・色で現在の状態をそのまま読めるようにする。
// 広告設定は広告管理画面に置く（2026-12-11、参拝者画面設定から移設）。

export function AdsEnabledToggle({
  checked,
  onChange,
  label,
  onText,
  offText,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  onText: string;
  offText: string;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
      }}
    >
      <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        style={{
          width: 56,
          height: 32,
          borderRadius: 999,
          border: 'none',
          backgroundColor: checked ? '#16a34a' : '#cbd5e1',
          position: 'relative',
          cursor: 'pointer',
          flexShrink: 0,
          padding: 0,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 4,
            left: checked ? 28 : 4,
            width: 24,
            height: 24,
            borderRadius: '50%',
            backgroundColor: '#ffffff',
            transition: 'left 0.15s',
          }}
        />
      </button>
      <span
        style={{
          fontSize: 13,
          fontWeight: 800,
          padding: '3px 12px',
          borderRadius: 999,
          color: checked ? '#15803d' : '#64748b',
          backgroundColor: checked ? '#dcfce7' : '#e2e8f0',
        }}
      >
        {checked ? onText : offText}
      </span>
    </div>
  );
}
