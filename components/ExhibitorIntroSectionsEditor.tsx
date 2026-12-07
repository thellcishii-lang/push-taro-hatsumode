'use client';

// components/ExhibitorIntroSectionsEditor.tsx
// お店ページの紹介セクション（画像＋文章、最大2段）の編集部品。
// 出店者のプロフィール編集（消込画面）と主催者の出店者編集で共用する。
// 画像は URL 貼り付けのみ（お店の写真と同じ作法。アップロードは持たない）。
// 値の持ち方と保存のタイミングは呼び出し側が決め、この部品は
// 「今の段の並び」を onChange でそのまま返す。
// 検証（https 必須・文字数・段数）はサーバー側
// （normalizeIntroSectionsInput）が正本で、画像も文章も無い段は
// 保存時に落とされる。
import {
  MAX_EXHIBITOR_INTRO_SECTIONS,
  MAX_EXHIBITOR_INTRO_TEXT_LENGTH,
  type ExhibitorIntroSection,
} from '@/lib/event-coupon';

export interface ExhibitorIntroSectionsLabels {
  /** 段の見出し（{n} は呼び出し側で置き換え済みの文字列）。 */
  sectionTitle: (index: number) => string;
  imageUrlLabel: string;
  textLabel: string;
  addButton: string;
  removeButton: string;
}

const defaultInputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '12px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 16,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const defaultLabelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginTop: 14,
};

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 600,
  borderRadius: 999,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  color: '#B3352B',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

export default function ExhibitorIntroSectionsEditor({
  sections,
  onChange,
  labels,
  inputStyle,
  labelStyle,
  disabled,
}: {
  sections: ExhibitorIntroSection[];
  onChange: (sections: ExhibitorIntroSection[]) => void;
  labels: ExhibitorIntroSectionsLabels;
  inputStyle?: React.CSSProperties;
  labelStyle?: React.CSSProperties;
  disabled?: boolean;
}) {
  const input = inputStyle ?? defaultInputStyle;
  const label = labelStyle ?? defaultLabelStyle;

  const updateSection = (
    index: number,
    patch: Partial<ExhibitorIntroSection>,
  ) => {
    onChange(
      sections.map((section, i) =>
        i === index ? { ...section, ...patch } : section,
      ),
    );
  };

  return (
    <div>
      {sections.map((section, index) => (
        <div
          key={index}
          style={{
            border: '1px solid #e2e8f0',
            borderRadius: 12,
            padding: '4px 14px 14px',
            marginTop: 12,
          }}
        >
          <p style={{ fontSize: 13, fontWeight: 700, margin: '10px 0 0' }}>
            {labels.sectionTitle(index)}
          </p>
          <label style={{ ...label, marginTop: 8 }}>
            {labels.imageUrlLabel}
            <input
              style={input}
              value={section.imageUrl ?? ''}
              onChange={(e) =>
                updateSection(index, {
                  imageUrl: e.target.value.trim()
                    ? e.target.value
                    : null,
                })
              }
              placeholder="https://…"
              disabled={disabled}
            />
          </label>
          {section.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={section.imageUrl}
              alt=""
              style={{
                width: '100%',
                borderRadius: 12,
                marginTop: 10,
                display: 'block',
              }}
            />
          )}
          <label style={label}>
            {labels.textLabel}
            <textarea
              style={{ ...input, minHeight: 76 }}
              value={section.text}
              maxLength={MAX_EXHIBITOR_INTRO_TEXT_LENGTH}
              onChange={(e) => updateSection(index, { text: e.target.value })}
              disabled={disabled}
            />
          </label>
          <p style={{ marginTop: 10 }}>
            <button
              type="button"
              onClick={() =>
                onChange(sections.filter((_, i) => i !== index))
              }
              disabled={disabled}
              style={{ ...smallButtonStyle, color: '#b91c1c' }}
            >
              {labels.removeButton}
            </button>
          </p>
        </div>
      ))}
      {sections.length < MAX_EXHIBITOR_INTRO_SECTIONS && (
        <p style={{ marginTop: 12 }}>
          <button
            type="button"
            onClick={() =>
              onChange([...sections, { imageUrl: null, text: '' }])
            }
            disabled={disabled}
            style={smallButtonStyle}
          >
            {labels.addButton}
          </button>
        </p>
      )}
    </div>
  );
}
