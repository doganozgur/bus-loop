import React, { useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  Flag,
  Pencil,
  Users,
  X,
} from 'lucide-react';
import { SupportedLang, translate } from '../services/i18n';

export interface AvatarPreset {
  id: string;
  labelKey: string;
  bg: string;
  image: string;
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: 'fox',
    labelKey: 'profile.avatar.fox',
    bg: 'linear-gradient(135deg, #fed7aa 0%, #fb923c 100%)',
    image: '/icons/avatar-fox.jpg',
  },
  {
    id: 'panda',
    labelKey: 'profile.avatar.panda',
    bg: 'linear-gradient(135deg, #bbf7d0 0%, #34d399 100%)',
    image: '/icons/avatar-panda.jpg',
  },
  {
    id: 'cat',
    labelKey: 'profile.avatar.cat',
    bg: 'linear-gradient(135deg, #e9d5ff 0%, #a855f7 100%)',
    image: '/icons/avatar-cat.jpg',
  },
  {
    id: 'dog',
    labelKey: 'profile.avatar.dog',
    bg: 'linear-gradient(135deg, #fef08a 0%, #f59e0b 100%)',
    image: '/icons/avatar-dog.jpg',
  },
  {
    id: 'lion',
    labelKey: 'profile.avatar.lion',
    bg: 'linear-gradient(135deg, #bae6fd 0%, #38bdf8 100%)',
    image: '/icons/avatar-lion.jpg',
  },
];

export function getAvatarPreset(avatarId: string): AvatarPreset {
  return AVATAR_PRESETS.find((a) => a.id === avatarId) ?? AVATAR_PRESETS[0];
}

export function computeDaysPlayed(firstPlayedDate: string): number {
  const parts = firstPlayedDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return 1;
  const start = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((today.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(1, diffDays + 1);
}

export const AvatarBadge: React.FC<{
  avatarId: string;
  size?: 'sm' | 'md' | 'lg';
}> = ({ avatarId, size = 'md' }) => {
  const preset = getAvatarPreset(avatarId);
  return (
    <span
      className={`avatar-badge avatar-${size}`}
      style={{ background: preset.bg }}
      aria-hidden="true"
    >
      <img
        src={preset.image}
        alt=""
        className="avatar-badge-img"
        draggable={false}
      />
    </span>
  );
};

interface ProfileModalProps {
  lang: SupportedLang;
  playerName: string;
  avatarId: string;
  firstPlayedDate: string;
  totalPassengersCollected: number;
  currentLevel: number;
  onUpdateProfile: (name: string, avatarId: string) => void;
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  lang,
  playerName,
  avatarId,
  firstPlayedDate,
  totalPassengersCollected,
  currentLevel,
  onUpdateProfile,
  onClose,
}) => {
  const [editingName, setEditingName] = useState(false);
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [draftName, setDraftName] = useState(playerName);
  const [selectedAvatar, setSelectedAvatar] = useState(getAvatarPreset(avatarId).id);

  const daysPlayed = computeDaysPlayed(firstPlayedDate);

  const commitName = () => {
    const cleaned =
      draftName.trim().slice(0, 16) || translate(lang, 'profile.defaultName');
    setDraftName(cleaned);
    setEditingName(false);
    onUpdateProfile(cleaned, selectedAvatar);
  };

  const handleAvatarSelect = (id: string) => {
    setSelectedAvatar(id);
    onUpdateProfile(draftName.trim().slice(0, 16) || playerName, id);
    setAvatarPickerOpen(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card profile-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          {avatarPickerOpen ? (
            <button
              className="profile-back-btn"
              onClick={() => setAvatarPickerOpen(false)}
              aria-label={translate(lang, 'profile.back')}
            >
              <ArrowLeft size={18} strokeWidth={2.6} />
              <span>{translate(lang, 'profile.chooseAvatar')}</span>
            </button>
          ) : (
            <h2 className="modal-title">{translate(lang, 'profile.title')}</h2>
          )}
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        {avatarPickerOpen ? (
          <div className="profile-avatar-picker-list">
            {AVATAR_PRESETS.map((preset) => {
              const isSelected = selectedAvatar === preset.id;
              return (
                <button
                  key={preset.id}
                  className={`profile-avatar-option ${isSelected ? 'selected' : ''}`}
                  onClick={() => handleAvatarSelect(preset.id)}
                >
                  <div className="profile-avatar-option-frame">
                    <AvatarBadge avatarId={preset.id} size="md" />
                    {isSelected && (
                      <span className="profile-avatar-check" aria-hidden="true">
                        <Check size={12} strokeWidth={3.2} />
                      </span>
                    )}
                  </div>
                  <span className="profile-avatar-option-label">
                    {translate(lang, preset.labelKey)}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            {/* Clickable Square Hero Avatar + Editable Name */}
            <div className="profile-hero">
              <button
                className="profile-hero-avatar-btn"
                onClick={() => setAvatarPickerOpen(true)}
                aria-label={translate(lang, 'profile.chooseAvatar')}
              >
                <AvatarBadge avatarId={selectedAvatar} size="lg" />
                <span className="profile-avatar-edit-badge" aria-hidden="true">
                  <Pencil size={13} strokeWidth={2.8} />
                </span>
              </button>

              {editingName ? (
                <div className="profile-name-edit-row">
                  <input
                    type="text"
                    className="profile-name-input"
                    value={draftName}
                    maxLength={16}
                    placeholder={translate(lang, 'profile.namePlaceholder')}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitName();
                    }}
                    autoFocus
                  />
                  <button
                    className="profile-name-save-btn"
                    onClick={commitName}
                    aria-label={translate(lang, 'profile.save')}
                  >
                    <Check size={16} strokeWidth={3} />
                  </button>
                </div>
              ) : (
                <button
                  className="profile-name-display"
                  onClick={() => setEditingName(true)}
                >
                  <span>{draftName || playerName}</span>
                  <Pencil size={14} strokeWidth={2.5} />
                </button>
              )}
            </div>

            {/* 3 Core Stats: Day Count, Total Passengers Collected, Current Level */}
            <div className="profile-stats-grid">
              <div className="profile-stat-card">
                <div className="profile-stat-icon day">
                  <Calendar size={18} strokeWidth={2.4} />
                </div>
                <div className="profile-stat-value">
                  {translate(lang, 'profile.dayValue', { n: daysPlayed })}
                </div>
                <div className="profile-stat-label">
                  {translate(lang, 'profile.dayCount')}
                </div>
              </div>

              <div className="profile-stat-card">
                <div className="profile-stat-icon passengers">
                  <Users size={18} strokeWidth={2.4} />
                </div>
                <div className="profile-stat-value">
                  {totalPassengersCollected.toLocaleString()}
                </div>
                <div className="profile-stat-label">
                  {translate(lang, 'profile.passengersCollected')}
                </div>
              </div>

              <div className="profile-stat-card">
                <div className="profile-stat-icon level">
                  <Flag size={18} strokeWidth={2.4} />
                </div>
                <div className="profile-stat-value">
                  {translate(lang, 'hud.level', { n: currentLevel })}
                </div>
                <div className="profile-stat-label">
                  {translate(lang, 'profile.currentLevel')}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
