'use client';

// app/event-admin/[eventId]/site/BlockEditor.tsx
// 特設サイトの説明ブロック編集（トップの説明エリアと説明ページで共用）。
// ブロックの形は lib/event-site.ts の SiteBlock と同じ。検証は保存時に
// サーバー側（normalizeSiteBlocks）で行うため、ここは入力部品の提供に
// 徹し、並び替え・追加・削除だけを面倒見る。
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import type { SiteBlock } from '@/lib/event-site';

const boxStyle: React.CSSProperties = {
  border: '1px solid #e2e8f0',
  borderRadius: 12,
  padding: 12,
  marginTop: 10,
  backgroundColor: '#f8fafc',
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '9px 10px',
  marginTop: 4,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 14,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 12.5,
  fontWeight: 600,
  marginTop: 10,
};

const smallButtonStyle: React.CSSProperties = {
  padding: '6px 12px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

const removeButtonStyle: React.CSSProperties = {
  ...smallButtonStyle,
  border: '1px solid #fca5a5',
  color: '#b91c1c',
};

/** リンクブロックのリンク先に選べる説明ページ（id とタイトルだけ）。 */
export interface SitePageOption {
  id: string;
  title: string;
}

function emptyBlock(type: SiteBlock['type']): SiteBlock {
  switch (type) {
    case 'text':
      return { type: 'text', text: '' };
    case 'heading-text':
      return { type: 'heading-text', level: 2, heading: '', text: '' };
    case 'image':
      return { type: 'image', imageUrl: '' };
    case 'text-image':
      return {
        type: 'text-image',
        level: 2,
        heading: '',
        text: '',
        imageUrl: '',
        imageSide: 'right',
      };
    case 'images-row':
      return { type: 'images-row', imageUrls: ['', '', ''] };
    case 'link':
      return { type: 'link', label: '', url: '' };
  }
}

function BlockFields({
  block,
  locale,
  pages,
  onChange,
}: {
  block: SiteBlock;
  locale: Locale;
  pages: SitePageOption[];
  onChange: (next: SiteBlock) => void;
}) {
  const levelSelect = (level: 2 | 3, set: (level: 2 | 3) => void) => (
    <label style={labelStyle}>
      {adminText(locale, 'blockLevelLabel')}
      <select
        style={inputStyle}
        value={level}
        onChange={(e) => set(Number(e.target.value) === 3 ? 3 : 2)}
      >
        <option value={2}>{adminText(locale, 'blockLevel2')}</option>
        <option value={3}>{adminText(locale, 'blockLevel3')}</option>
      </select>
    </label>
  );
  const headingInput = (heading: string, set: (v: string) => void) => (
    <label style={labelStyle}>
      {adminText(locale, 'blockHeadingLabel')}
      <input
        style={inputStyle}
        value={heading}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
  const textArea = (text: string, set: (v: string) => void) => (
    <label style={labelStyle}>
      {adminText(locale, 'blockTextLabel')}
      <textarea
        style={{ ...inputStyle, minHeight: 90 }}
        value={text}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
  const imageInput = (url: string, set: (v: string) => void) => (
    <label style={labelStyle}>
      {adminText(locale, 'blockImageUrlLabel')}
      <input
        style={inputStyle}
        value={url}
        onChange={(e) => set(e.target.value)}
        placeholder="https://"
      />
    </label>
  );

  switch (block.type) {
    case 'text':
      return textArea(block.text, (text) => onChange({ ...block, text }));
    case 'heading-text':
      return (
        <>
          {levelSelect(block.level, (level) => onChange({ ...block, level }))}
          {headingInput(block.heading, (heading) =>
            onChange({ ...block, heading }),
          )}
          {textArea(block.text, (text) => onChange({ ...block, text }))}
        </>
      );
    case 'image':
      return imageInput(block.imageUrl, (imageUrl) =>
        onChange({ ...block, imageUrl }),
      );
    case 'text-image':
      return (
        <>
          {levelSelect(block.level, (level) => onChange({ ...block, level }))}
          {headingInput(block.heading, (heading) =>
            onChange({ ...block, heading }),
          )}
          {textArea(block.text, (text) => onChange({ ...block, text }))}
          {imageInput(block.imageUrl, (imageUrl) =>
            onChange({ ...block, imageUrl }),
          )}
          <label style={labelStyle}>
            {adminText(locale, 'blockImageSideLabel')}
            <select
              style={inputStyle}
              value={block.imageSide}
              onChange={(e) =>
                onChange({
                  ...block,
                  imageSide: e.target.value === 'left' ? 'left' : 'right',
                })
              }
            >
              <option value="right">
                {adminText(locale, 'blockImageSideRight')}
              </option>
              <option value="left">
                {adminText(locale, 'blockImageSideLeft')}
              </option>
            </select>
          </label>
        </>
      );
    case 'link': {
      const targetKind = block.pageId !== undefined ? 'page' : 'url';
      return (
        <>
          <label style={labelStyle}>
            {adminText(locale, 'blockLinkLabelLabel')}
            <input
              style={inputStyle}
              value={block.label}
              onChange={(e) => onChange({ ...block, label: e.target.value })}
            />
          </label>
          <label style={labelStyle}>
            {adminText(locale, 'blockLinkTargetLabel')}
            <select
              style={inputStyle}
              value={targetKind}
              onChange={(e) => {
                if (e.target.value === 'page') {
                  onChange({
                    type: 'link',
                    label: block.label,
                    pageId: pages[0]?.id ?? '',
                  });
                } else {
                  onChange({ type: 'link', label: block.label, url: '' });
                }
              }}
            >
              <option value="page">
                {adminText(locale, 'blockLinkTargetPage')}
              </option>
              <option value="url">
                {adminText(locale, 'blockLinkTargetUrl')}
              </option>
            </select>
          </label>
          {targetKind === 'page' ? (
            pages.length > 0 ? (
              <label style={labelStyle}>
                {adminText(locale, 'blockLinkPageLabel')}
                <select
                  style={inputStyle}
                  value={block.pageId}
                  onChange={(e) =>
                    onChange({
                      type: 'link',
                      label: block.label,
                      pageId: e.target.value,
                    })
                  }
                >
                  {pages.map((page) => (
                    <option key={page.id} value={page.id}>
                      {page.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 8 }}>
                {adminText(locale, 'blockLinkNoPages')}
              </p>
            )
          ) : (
            <label style={labelStyle}>
              {adminText(locale, 'blockLinkUrlLabel')}
              <input
                style={inputStyle}
                value={block.url ?? ''}
                onChange={(e) =>
                  onChange({ type: 'link', label: block.label, url: e.target.value })
                }
                placeholder="https://"
              />
            </label>
          )}
        </>
      );
    }
    case 'images-row':
      return (
        <>
          {block.imageUrls.map((url, i) => (
            <label key={i} style={labelStyle}>
              {adminText(locale, 'blockImageUrlLabel')} {i + 1}
              <input
                style={inputStyle}
                value={url}
                placeholder="https://"
                onChange={(e) => {
                  const imageUrls = [...block.imageUrls];
                  imageUrls[i] = e.target.value;
                  onChange({ ...block, imageUrls });
                }}
              />
            </label>
          ))}
        </>
      );
  }
}

const TYPE_LABEL_KEYS = {
  text: 'blockTypeText',
  'heading-text': 'blockTypeHeadingText',
  image: 'blockTypeImage',
  'text-image': 'blockTypeTextImage',
  'images-row': 'blockTypeImagesRow',
  link: 'blockTypeLink',
} as const;

export function BlockEditor({
  blocks,
  locale,
  pages = [],
  onChange,
}: {
  blocks: SiteBlock[];
  locale: Locale;
  pages?: SitePageOption[];
  onChange: (blocks: SiteBlock[]) => void;
}) {
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <div>
      {blocks.map((block, index) => (
        <div key={index} style={boxStyle}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 800 }}>
              {adminText(locale, TYPE_LABEL_KEYS[block.type])}
            </span>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              style={smallButtonStyle}
              onClick={() => move(index, -1)}
              disabled={index === 0}
            >
              ↑
            </button>
            <button
              type="button"
              style={smallButtonStyle}
              onClick={() => move(index, 1)}
              disabled={index === blocks.length - 1}
            >
              ↓
            </button>
            <button
              type="button"
              style={removeButtonStyle}
              onClick={() =>
                onChange(blocks.filter((_, i) => i !== index))
              }
            >
              {adminText(locale, 'blockRemove')}
            </button>
          </div>
          <BlockFields
            block={block}
            locale={locale}
            pages={pages}
            onChange={(next) =>
              onChange(blocks.map((b, i) => (i === index ? next : b)))
            }
          />
        </div>
      ))}
      <div
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          marginTop: 12,
          flexWrap: 'wrap',
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 600 }}>
          {adminText(locale, 'blockAddLabel')}
        </span>
        {(Object.keys(TYPE_LABEL_KEYS) as Array<SiteBlock['type']>).map(
          (type) => (
            <button
              key={type}
              type="button"
              style={smallButtonStyle}
              onClick={() => onChange([...blocks, emptyBlock(type)])}
            >
              ＋ {adminText(locale, TYPE_LABEL_KEYS[type])}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
