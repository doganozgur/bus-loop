import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

class SoundService {
  private ctx: AudioContext | null = null;
  public soundEnabled = true;
  public hapticsEnabled = true;

  private ensureContext(): AudioContext | null {
    if (!this.soundEnabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainPeak = 0.14,
    slideTo?: number
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playEscape(): void {
    this.playTone(360, 0.14, 'triangle', 0.14, 620);
    this.hapticImpact(ImpactStyle.Light);
  }

  public playBlocked(): void {
    this.playTone(150, 0.12, 'sawtooth', 0.09, 95);
    this.hapticImpact(ImpactStyle.Medium);
  }

  public playBoard(streak = 0): void {
    const pitch = 520 + Math.min(streak, 8) * 45;
    this.playTone(pitch, 0.08, 'sine', 0.1);
  }

  public playDepart(): void {
    this.playTone(523.25, 0.14, 'triangle', 0.13);
    setTimeout(() => this.playTone(659.25, 0.14, 'triangle', 0.13), 75);
    setTimeout(() => this.playTone(783.99, 0.22, 'triangle', 0.15), 150);
    this.hapticNotification(NotificationType.Success);
  }

  public playBooster(): void {
    this.playTone(440, 0.12, 'sine', 0.14, 880);
    this.hapticImpact(ImpactStyle.Medium);
  }

  public playWin(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      setTimeout(() => this.playTone(n, 0.22, 'triangle', 0.16), i * 110);
    });
    this.hapticNotification(NotificationType.Success);
  }

  public playWheelTick(): void {
    this.playTone(760, 0.032, 'triangle', 0.08, 420);
    this.hapticImpact(ImpactStyle.Light);
  }

  private hapticImpact(style: ImpactStyle): void {
    if (!this.hapticsEnabled || !Capacitor.isNativePlatform()) return;
    Haptics.impact({ style }).catch(() => {});
  }

  private hapticNotification(type: NotificationType): void {
    if (!this.hapticsEnabled || !Capacitor.isNativePlatform()) return;
    Haptics.notification({ type }).catch(() => {});
  }
}

export const soundService = new SoundService();
