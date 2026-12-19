import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFailure, NetworkFailure, ReadApi } from '../read-api';
import { I18n } from './i18n';
import { LanguagePreferenceService } from './language-preference';

function setup(api: Partial<ReadApi>) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: ReadApi, useValue: api }],
  });
  return {
    service: TestBed.inject(LanguagePreferenceService),
    i18n: TestBed.inject(I18n),
  };
}

describe('#352 LanguagePreferenceService (ADR-39 §1/§3)', () => {
  beforeEach(() => localStorage.clear());

  it('applies a stored account language', async () => {
    const preferences = vi.fn().mockResolvedValue({ language: 'de' });
    const { service, i18n } = setup({ preferences });
    i18n.setLanguage('en');
    service.setAccount('a1');
    await service.load('a1');
    expect(i18n.language()).toBe('de');
  });

  it('PUTs the current effective language exactly once when null', async () => {
    const preferences = vi.fn().mockResolvedValue({ language: null });
    const putPreference = vi.fn().mockResolvedValue({ language: 'en' });
    const { service, i18n } = setup({ preferences, putPreference });
    i18n.setLanguage('en');
    service.setAccount('a1');
    await service.load('a1');
    expect(putPreference).toHaveBeenCalledOnce();
    expect(putPreference).toHaveBeenCalledWith('en');
  });

  it('drops a stale GET response after an account switch', async () => {
    let resolve!: (value: { language: string | null }) => void;
    const pending = new Promise<{ language: string | null }>((r) => {
      resolve = r;
    });
    const preferences = vi.fn().mockReturnValue(pending);
    const { service, i18n } = setup({ preferences });
    i18n.setLanguage('en');
    service.setAccount('a1');
    const loading = service.load('a1');
    service.setAccount('a2');
    resolve({ language: 'de' });
    await loading;
    expect(i18n.language()).toBe('en');
  });

  it('keeps the current language silently on a GET failure', async () => {
    const preferences = vi
      .fn()
      .mockRejectedValue(new NetworkFailure(new Error()));
    const { service, i18n } = setup({ preferences });
    i18n.setLanguage('en');
    service.setAccount('a1');
    await expect(service.load('a1')).resolves.toBe(false);
    expect(i18n.language()).toBe('en');
  });

  it('loadOnce() reads once per account and retries after a failed read', async () => {
    const preferences = vi
      .fn()
      .mockRejectedValueOnce(new NetworkFailure(new Error()))
      .mockResolvedValue({ language: 'de' });
    const { service, i18n } = setup({ preferences });
    i18n.setLanguage('en');
    service.setAccount('a1');
    await service.loadOnce('a1');
    expect(i18n.language()).toBe('en');
    await service.loadOnce('a1');
    expect(i18n.language()).toBe('de');
    await service.loadOnce('a1');
    expect(preferences).toHaveBeenCalledTimes(2);
    service.setAccount('a2');
    await service.loadOnce('a2');
    expect(preferences).toHaveBeenCalledTimes(3);
  });

  it('select() applies immediately, then persists', async () => {
    const putPreference = vi.fn().mockResolvedValue({ language: 'de' });
    const { service, i18n } = setup({ putPreference });
    service.setAccount('a1');
    await service.select('de');
    expect(i18n.language()).toBe('de');
    expect(putPreference).toHaveBeenCalledWith('de');
    expect(service.lastError()).toBe(false);
  });

  it('select() on PUT failure keeps the local language and flags lastError', async () => {
    const putPreference = vi.fn().mockRejectedValue(new ApiFailure(500));
    const { service, i18n } = setup({ putPreference });
    service.setAccount('a1');
    await service.select('de');
    expect(i18n.language()).toBe('de');
    expect(service.lastError()).toBe(true);
  });
});
