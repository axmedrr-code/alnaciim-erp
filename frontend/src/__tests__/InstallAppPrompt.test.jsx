import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import InstallAppPrompt, { isIosSafari } from '../components/InstallAppPrompt';

function firePrompt(outcome = 'accepted') {
  const e = new Event('beforeinstallprompt');
  e.prompt = vi.fn();
  e.userChoice = Promise.resolve({ outcome });
  act(() => { window.dispatchEvent(e); });
  return e;
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false });
});

describe('Install app prompt', () => {
  it('stays hidden until the browser offers installation, then installs on click', async () => {
    render(<InstallAppPrompt />);
    expect(screen.queryByRole('region', { name: 'Install app' })).toBeNull();
    const e = firePrompt();
    fireEvent.click(await screen.findByRole('button', { name: /Install/ }));
    expect(e.prompt).toHaveBeenCalled();
    await act(async () => {});
    expect(screen.queryByRole('region', { name: 'Install app' })).toBeNull();
  });

  it('"Not now" hides it and keeps it hidden on the next visit', async () => {
    const { unmount } = render(<InstallAppPrompt />);
    firePrompt();
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('region', { name: 'Install app' })).toBeNull();
    unmount();
    render(<InstallAppPrompt />);
    firePrompt();
    expect(screen.queryByRole('region', { name: 'Install app' })).toBeNull();
  });

  it('is not shown inside the installed app', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    render(<InstallAppPrompt />);
    firePrompt();
    expect(screen.queryByRole('region', { name: 'Install app' })).toBeNull();
  });

  it('recognises iPhone Safari (which needs Share -> Add to Home Screen) but not Chrome on iPhone', () => {
    expect(isIosSafari('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toBe(true);
    expect(isIosSafari('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile/15E148 Safari/604.1')).toBe(false);
    expect(isIosSafari('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36')).toBe(false);
  });
});
