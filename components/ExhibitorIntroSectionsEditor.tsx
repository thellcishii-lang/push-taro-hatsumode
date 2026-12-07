'use client';

// components/ExhibitorIntroSectionsEditor.tsx
// お店ページの紹介セクション（画像＋文章、最大2段）の編集部品。
// 出店者本人のプロフィール編集（ExhibitorProfileSection）と主催者
// コンソールの出店者編集フォームで共有する。文言は呼び出し側が
// 言語に合わせて渡す（REDEEM_TEXT / ADMIN_TEXT）。
// 画像は、お店の写真と同じ CouponImagePicker（アップロード＋URL
// 貼り付け）を使う。uploadFile が無い呼び出しでは URL 入力だけになる。
// 値の持ち方と保存のタイミングは呼び出し側が決め、この部品は
// 「今の段の並び」を onChange でそのまま返す。検証（https 必須・
// 文字数・段数）はサーバー側（normalizeIntroSectionsInput）が正本。
import type { CSSProperties } from 'react';
import type { ExhibitorIntroSection } from '@/lib/event-coupon';
import CouponImagePicker from '@/components/CouponImagePicker';

// 段数の上限は lib/event-coupon.ts の maxIntroSectionsForKind が正本
// （サーバー側で検証する。出店者2段・広告主3段）。ここはクライアント
// 部品なのでサーバーモジュールを読み込まず、呼び出し側が種類に応じた
// 上限を maxSections で渡す（省略時は出店者の2段）。
const DEFAULT_MAX_SECTIONS = 2;

export interface ExhibitorIntroSectionsEditorLabels {
  /** セクションの見出し（例: 紹介セクション 1）。 */
  sectionTitle: (index: number) => string;
  /** 画像URL欄のラベル（ピッカーのラベルにも使う）。 */
  imageUrlLabel: string;
  /** 文章欄のラベル。 */
  textLabel: string;
  /** セクション追加ボタンの文言。 */
  addButton: string;
  /** セクション削除ボタンの文言。 */
  removeButton: string;
}

export interface ExhibitorIntroSectionsPickerLabels {
  select: string;
  remove: string;
  uploading: string;
  uploadFailed: string;
}

export default function ExhibitorIntroSectionsEditor({
  sections,
  onChange,
  labels,
  uploadFile,
  pickerLabels,
  inputStyle,
  labelStyle,
  disabled,
  maxSections = DEFAULT_MAX_SECTIONS,
}: {
  sections: ExhibitorIntroSection[];
  onChange: (sections: ExhibitorIntroSection[]) => void;
  labels: ExhibitorIntroSectionsEditorLabels;
  /** 段数の上限（出店者2・広告主3）。サーバー側の検証が正本。 */
  maxSections?: number;
  /** 画像ファイルをアップロードして公開 URL を返す（任意）。 */
  uploadFile?: (file: File) => Promise<string>;
  /** CouponImagePicker 用の文言（uploadFile を渡すとき用）。 */
  pickerLabels?: ExhibitorIntroSectionsPickerLabels;
  inputStyle?: CSSProperties;
  labelStyle?: CSSProperties;
  disabled?: boolean;
}) {
  const update = (index: number, patch: Partial<ExhibitorIntroSection>) => {
    onChange(
      sections.map((section, i) =>
        i === index ? { ...section, ...patch } : section,
      ),
    );
  };
  const remove = (index: number) => {
    onChange(sections.filter((_, i) => i !== index));
  };
  const add = () => {
    if (sections.length >= maxSections) return;
    onChange([...sections, { imageUrl: null, text: '' }]);
  };

  return (
    <div>
      {sections.map((section, index) => (
        <div key={index} style={{ marginTop: 10 }}>
          <span style={labelStyle}>{labels.sectionTitle(index)}</span>
          {uploadFile && pickerLabels ? (
            <CouponImagePicker
              imageUrl={section.imageUrl}
              onChange={(url) => update(index, { imageUrl: url })}
              uploadFile={uploadFile}
              disabled={disabled}
              showUrlInput
              labels={{
                label: labels.imageUrlLabel,
                select: pickerLabels.select,
                remove: pickerLabels.remove,
                uploading: pickerLabels.uploading,
                uploadFailed: pickerLabels.uploadFailed,
                urlLabel: labels.imageUrlLabel,
                urlPlaceholder: 'https://…',
              }}
            />
          ) : (
            <>
              <input
                style={inputStyle}
                value={section.imageUrl ?? ''}
                placeholder="https://…"
                disabled={disabled}
                onChange={(e) =>
                  update(index, {
                    imageUrl: e.target.value.trim()
                      ? e.target.value
                      : null,
                  })
                }
              />
              {section.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={section.imageUrl}
                  alt=""
                  style={{
                    display: 'block',
                    width: '100%',
                    maxHeight: 180,
                    objectFit: 'cover',
                    borderRadius: 12,
                    marginTop: 8,
                  }}
                />
              )}
            </>
          )}
          <label style={labelStyle}>
            {labels.textLabel}
            <textarea
              style={{ ...inputStyle, minHeight: 72 }}
              value={section.text}
              maxLength={300}
              disabled={disabled}
              onChange={(e) => update(index, { text: e.target.value })}
            />
          </label>
          <button
            type="button"
            onClick={() => remove(index)}
            disabled={disabled}
            style={{
              marginTop: 8,
              padding: '7px 12px',
              fontSize: 12.5,
              fontWeight: 600,
              borderRadius: 10,
              border: '1px solid #cbd5e1',
              backgroundColor: '#ffffff',
              color: '#b3352b',
              cursor: 'pointer',
            }}
          >
            {labels.removeButton}
          </button>
        </div>
      ))}
      {sections.length < maxSections && (
        <button
          type="button"
          onClick={add}
          disabled={disabled}
          style={{
            marginTop: 10,
            padding: '8px 14px',
            fontSize: 13,
            fontWeight: 600,
            borderRadius: 10,
            border: '1px dashed #94a3b8',
            backgroundColor: '#ffffff',
            color: '#334155',
            cursor: 'pointer',
          }}
        >
          ＋ {labels.addButton}
        </button>
      )}
    </div>
  );
}
