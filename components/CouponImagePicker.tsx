'use client';

// components/CouponImagePicker.tsx
// 画像の選択部品（クーポン画像とお店の写真で共用。主催者管理画面③と
// 出店者の消込画面に出る）。
// ファイルを選ぶと uploadFile（呼び出し側の認証でアップロード API を
// 叩く）で Storage に保存し、返った URL を onChange に渡す。
// showUrlInput を付けると URL の貼り付け欄も出し、入力を終えた
// （フォーカスを外す／Enter）時点で onChange に渡す。
// 保存（ドキュメントへの反映）のタイミングは呼び出し側が決める:
// フォーム類は保存ボタンでまとめて送り、一覧カードと出店者画面の
// クーポンはその場で保存する。
// 検証（jpg/png/webp・5MB）はサーバー側が正本で、
// 失敗したらサーバーの理由をそのまま出す。
import { useEffect, useRef, useState } from 'react';

export interface CouponImagePickerLabels {
  label: string;
  select: string;
  remove: string;
  uploading: string;
  uploadFailed: string;
  /** URL 貼り付け欄の見出し（showUrlInput のときに使う）。 */
  urlLabel?: string;
  /** URL 貼り付け欄のプレースホルダ。 */
  urlPlaceholder?: string;
}

const ACCENT = '#B3352B';

export default function CouponImagePicker({
  imageUrl,
  onChange,
  uploadFile,
  labels,
  disabled,
  showUrlInput,
}: {
  /** 現在の画像URL（未設定は null）。 */
  imageUrl: string | null;
  /** アップロード完了（URL）・取り外し（null）を親へ伝える。 */
  onChange: (url: string | null) => void;
  /** ファイルをアップロードして公開 URL を返す（認証は呼び出し側）。 */
  uploadFile: (file: File) => Promise<string>;
  labels: CouponImagePickerLabels;
  disabled?: boolean;
  /** URL の貼り付け欄も出す（お店の写真用）。 */
  showUrlInput?: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  // URL 貼り付け欄の入力中テキスト。確定（blur / Enter）で onChange に渡し、
  // 外から imageUrl が変わったら（アップロード完了・取り外し）追随する。
  const [urlText, setUrlText] = useState(imageUrl ?? '');
  useEffect(() => {
    setUrlText(imageUrl ?? '');
  }, [imageUrl]);

  const commitUrlText = () => {
    const value = urlText.trim();
    onChange(value ? value : null);
  };

  const handleSelected = async (files: FileList | null) => {
    const file = files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const url = await uploadFile(file);
      onChange(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : labels.uploadFailed);
    } finally {
      setUploading(false);
    }
  };

  const smallButtonStyle: React.CSSProperties = {
    padding: '7px 14px',
    fontSize: 12.5,
    fontWeight: 600,
    borderRadius: 999,
    border: '1px solid #D9D4EC',
    backgroundColor: '#ffffff',
    color: ACCENT,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  };

  return (
    <div>
      <span style={{ fontSize: 13, fontWeight: 600 }}>{labels.label}</span>
      {imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt=""
          style={{
            display: 'block',
            width: '100%',
            maxWidth: 320,
            borderRadius: 12,
            marginTop: 8,
          }}
        />
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={() => fileInputRef.current?.click()}
          style={{ ...smallButtonStyle, opacity: disabled || uploading ? 0.6 : 1 }}
        >
          {uploading ? labels.uploading : labels.select}
        </button>
        {imageUrl && (
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => onChange(null)}
            style={{
              ...smallButtonStyle,
              color: '#b91c1c',
              opacity: disabled || uploading ? 0.6 : 1,
            }}
          >
            {labels.remove}
          </button>
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => void handleSelected(e.target.files)}
      />
      {showUrlInput && (
        <label style={{ display: 'block', marginTop: 10 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>
            {labels.urlLabel}
          </span>
          <input
            type="text"
            value={urlText}
            disabled={disabled || uploading}
            placeholder={labels.urlPlaceholder ?? 'https://…'}
            onChange={(e) => setUrlText(e.target.value)}
            onBlur={commitUrlText}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitUrlText();
              }
            }}
            style={{
              display: 'block',
              width: '100%',
              padding: '9px 10px',
              marginTop: 5,
              border: '1px solid #cbd5e1',
              borderRadius: 10,
              fontSize: 14,
              backgroundColor: '#ffffff',
              boxSizing: 'border-box',
            }}
          />
        </label>
      )}
      {error && (
        <p style={{ fontSize: 12.5, color: '#b91c1c', marginTop: 6 }}>{error}</p>
      )}
    </div>
  );
}
