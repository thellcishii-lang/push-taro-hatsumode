import { describe, expect, it } from 'vitest';
import {
  buildProvisioningUpdate,
  decideProvisioning,
  newlyEnabledOptionKinds,
  validateCreateInput,
  type ProvisionOrganizerInput,
} from './provisioning';

describe('decideProvisioning', () => {
  it('レコードが無ければ create', () => {
    expect(decideProvisioning(null)).toBe('create');
  });
  it('ownerUid 未設定（途中状態）なら create で続きから', () => {
    expect(decideProvisioning({ ownerUid: null })).toBe('create');
  });
  it('ownerUid 設定済みなら update（枠の追随）', () => {
    expect(decideProvisioning({ ownerUid: 'uid-123' })).toBe('update');
  });
});

describe('buildProvisioningUpdate', () => {
  it('枠だけなら枠だけの patch になる', () => {
    expect(
      buildProvisioningUpdate({
        companyName: '',
        subscriberCap: 100000,
        couponCap: 200,
      }),
    ).toEqual({ subscriberCap: 100000, couponCap: 200 });
  });
  it('会社情報が送られれば含める', () => {
    expect(
      buildProvisioningUpdate({
        companyName: '株式会社テスト',
        address: '東京都千代田区1-1',
        phone: '03-0000-0000',
      }),
    ).toEqual({
      companyName: '株式会社テスト',
      address: '東京都千代田区1-1',
      phone: '03-0000-0000',
    });
  });
  it('何も送られなければ空（no-op）', () => {
    expect(buildProvisioningUpdate({ companyName: '' })).toEqual({});
  });
  it('空文字の会社名は含めない（誤って消さない）', () => {
    expect(buildProvisioningUpdate({ companyName: '  ' })).toEqual({});
  });

  describe('一時上げまわりの任意項目', () => {
    it('正しい日付と復帰枠は含める', () => {
      expect(
        buildProvisioningUpdate({
          companyName: '',
          tempSubscriberCapUntil: '2026-12-31',
          restoredSubscriberCap: 50000,
        }),
      ).toEqual({
        tempSubscriberCapUntil: '2026-12-31',
        restoredSubscriberCap: 50000,
      });
    });
    it('ISO日時形式でも日付として読めれば含める', () => {
      expect(
        buildProvisioningUpdate({
          companyName: '',
          tempSubscriberCapUntil: '2026-12-31T23:59:59+09:00',
        }),
      ).toEqual({ tempSubscriberCapUntil: '2026-12-31T23:59:59+09:00' });
    });
    it('null は明示的なクリアとして含める', () => {
      expect(
        buildProvisioningUpdate({
          companyName: '',
          tempSubscriberCapUntil: null,
          restoredSubscriberCap: null,
        }),
      ).toEqual({ tempSubscriberCapUntil: null, restoredSubscriberCap: null });
    });
    it('送られなければ含めない（既存値を変えない）', () => {
      expect(buildProvisioningUpdate({ companyName: '' })).toEqual({});
    });
    it('日付として読めない文字列は無視する（リクエスト全体は落とさない）', () => {
      expect(
        buildProvisioningUpdate({ companyName: '', tempSubscriberCapUntil: '来月末' }),
      ).toEqual({});
      expect(
        buildProvisioningUpdate({ companyName: '', tempSubscriberCapUntil: '2026-13-40' }),
      ).toEqual({});
    });
    it('復帰枠が数値でなければ・負なら無視する', () => {
      expect(
        buildProvisioningUpdate({ companyName: '', restoredSubscriberCap: Number.NaN }),
      ).toEqual({});
      expect(buildProvisioningUpdate({ companyName: '', restoredSubscriberCap: -1 })).toEqual(
        {},
      );
    });
  });

  describe('購読者枠（subscriberCap）と無制限（null）', () => {
    it('数値が送られれば含める（500k の料金段階を含む）', () => {
      expect(buildProvisioningUpdate({ companyName: '', subscriberCap: 500000 })).toEqual({
        subscriberCap: 500000,
      });
    });
    it('null は「無制限」の明示として含める', () => {
      expect(buildProvisioningUpdate({ companyName: '', subscriberCap: null })).toEqual({
        subscriberCap: null,
      });
    });
    it('送られなければ含めない（既存値を変えない）', () => {
      expect(buildProvisioningUpdate({ companyName: '' })).toEqual({});
      expect(buildProvisioningUpdate({ companyName: '', subscriberCap: undefined })).toEqual(
        {},
      );
    });
    it('不正値（NaN / 負数 / 文字列）は無視する', () => {
      expect(buildProvisioningUpdate({ companyName: '', subscriberCap: Number.NaN })).toEqual(
        {},
      );
      expect(buildProvisioningUpdate({ companyName: '', subscriberCap: -1 })).toEqual({});
      expect(
        buildProvisioningUpdate({
          companyName: '',
          subscriberCap: '50000' as unknown as number,
        }),
      ).toEqual({});
    });
  });

  describe('課金オプション（billingOptionEnabled）', () => {
    it('boolean が送られれば含める（true / false 両方）', () => {
      expect(
        buildProvisioningUpdate({ companyName: '', billingOptionEnabled: true }),
      ).toEqual({ billingOptionEnabled: true });
      expect(
        buildProvisioningUpdate({ companyName: '', billingOptionEnabled: false }),
      ).toEqual({ billingOptionEnabled: false });
    });
    it('送られなければ含めない（既存値を変えない）', () => {
      expect(buildProvisioningUpdate({ companyName: '' })).toEqual({});
      expect(
        buildProvisioningUpdate({
          companyName: '',
          billingOptionEnabled: undefined,
        }),
      ).toEqual({});
    });
  });

  describe('広告オプション（adsOptionEnabled）', () => {
    it('boolean が送られれば含める（true / false 両方）', () => {
      expect(
        buildProvisioningUpdate({ companyName: '', adsOptionEnabled: true }),
      ).toEqual({ adsOptionEnabled: true });
      expect(
        buildProvisioningUpdate({ companyName: '', adsOptionEnabled: false }),
      ).toEqual({ adsOptionEnabled: false });
    });
    it('送られなければ含めない（既存値を変えない）', () => {
      expect(
        buildProvisioningUpdate({ companyName: '', adsOptionEnabled: undefined }),
      ).toEqual({});
    });
  });
});

const createInput = (overrides: Partial<ProvisionOrganizerInput> = {}): ProvisionOrganizerInput => ({
  contractId: 'contract-1',
  email: 'owner@example.com',
  password: 'initial-pass',
  companyName: '株式会社テスト',
  startDate: '2026-11-08',
  ...overrides,
});

describe('validateCreateInput', () => {
  it('揃っていれば null', () => {
    expect(validateCreateInput(createInput())).toBeNull();
  });
  it('email が不正ならエラー', () => {
    expect(validateCreateInput(createInput({ email: '' }))).toBe('有効な email が必要です');
    expect(validateCreateInput(createInput({ email: 'no-at-mark' }))).toBe(
      '有効な email が必要です',
    );
  });
  it('パスワードが無い・短いとエラー（新規作成では必須）', () => {
    expect(validateCreateInput(createInput({ password: undefined }))).toBe(
      'password は6文字以上が必要です',
    );
    expect(validateCreateInput(createInput({ password: '12345' }))).toBe(
      'password は6文字以上が必要です',
    );
  });
  it('会社名が空ならエラー', () => {
    expect(validateCreateInput(createInput({ companyName: '' }))).toBe(
      'companyName が必要です',
    );
  });
  it('startDate の形式が違えばエラー', () => {
    expect(validateCreateInput(createInput({ startDate: '2026/11/08' }))).toBe(
      'startDate は YYYY-MM-DD 形式で指定してください',
    );
  });
});

describe('newlyEnabledOptionKinds（決済完了メールの遷移判定）', () => {
  const none = { billingOptionEnabled: false, adsOptionEnabled: false };

  it('無効→有効になったオプションだけを返す', () => {
    expect(newlyEnabledOptionKinds(none, { billingOptionEnabled: true })).toEqual([
      'billing',
    ]);
    expect(newlyEnabledOptionKinds(none, { adsOptionEnabled: true })).toEqual([
      'ads',
    ]);
    expect(
      newlyEnabledOptionKinds(none, {
        billingOptionEnabled: true,
        adsOptionEnabled: true,
      }),
    ).toEqual(['billing', 'ads']);
  });

  it('既に有効なものへ true が再送されても数えない（二重送信防止）', () => {
    expect(
      newlyEnabledOptionKinds(
        { billingOptionEnabled: true, adsOptionEnabled: true },
        { billingOptionEnabled: true, adsOptionEnabled: true },
      ),
    ).toEqual([]);
  });

  it('未送信・無効化では数えない', () => {
    expect(newlyEnabledOptionKinds(none, {})).toEqual([]);
    expect(
      newlyEnabledOptionKinds(
        { billingOptionEnabled: true, adsOptionEnabled: false },
        { billingOptionEnabled: false },
      ),
    ).toEqual([]);
  });
});
