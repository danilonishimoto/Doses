import React, { useState, useEffect, useCallback } from 'react';
import { CloseIcon, DosesLogo } from '../../assets/icons';
import {
  shouldShowSafariPwaPrompt,
  dismissSafariPwaPrompt,
  DeviceEnvironment,
} from '../../utils/safariPwaPrompt';

export interface SafariInstallPwaModalProps {
  /**
   * Força a abertura para testes ou previews visuais.
   */
  forceOpen?: boolean;
  /**
   * Callback opcional disparado quando o modal é fechado ou dispensado.
   */
  onDismiss?: () => void;
  /**
   * Sobrescreve o ambiente do dispositivo para testes.
   */
  environmentOverride?: DeviceEnvironment;
}

export const SafariInstallPwaModal: React.FC<SafariInstallPwaModalProps> = ({
  forceOpen,
  onDismiss,
  environmentOverride,
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(() => {
    if (forceOpen) return true;
    return shouldShowSafariPwaPrompt(environmentOverride);
  });

  useEffect(() => {
    if (forceOpen !== undefined) {
      setIsOpen(forceOpen);
      return;
    }
    setIsOpen(shouldShowSafariPwaPrompt(environmentOverride));
  }, [forceOpen, environmentOverride]);

  const handleClose = useCallback(() => {
    dismissSafariPwaPrompt();
    setIsOpen(false);
    onDismiss?.();
  }, [onDismiss]);

  // Acessibilidade: fechar ao pressionar a tecla Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="safari-pwa-title"
      aria-describedby="safari-pwa-desc"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 2, 3, 0.55)',
        backdropFilter: 'blur(4px)',
        WebkitBackdropFilter: 'blur(4px)',
        zIndex: 1200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        paddingTop: 'max(16px, env(safe-area-inset-top))',
        paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        className="safari-pwa-modal-card"
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: 24,
          maxWidth: 400,
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.15), 0 10px 10px -5px rgba(0, 0, 0, 0.08)',
          overflow: 'hidden',
        }}
      >
        {/* Cabeçalho do Card com Logo, Título e Botão Fechar */}
        <div
          style={{
            padding: '20px 20px 16px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            borderBottom: '1px solid #EEF2F6',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                backgroundColor: '#F4F7FB',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <DosesLogo width={36} height={36} />
            </div>
            <h2
              id="safari-pwa-title"
              style={{
                margin: 0,
                fontSize: 20,
                fontWeight: 700,
                color: '#000203',
                fontFamily: 'Urbanist, sans-serif',
                lineHeight: 1.25,
              }}
            >
              Instale o Doses
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Fechar modal"
            style={{
              background: 'transparent',
              border: 'none',
              padding: 8,
              margin: '-8px -4px 0 0',
              cursor: 'pointer',
              color: '#64748B',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 8,
              minWidth: 44,
              minHeight: 44,
            }}
          >
            <CloseIcon size={20} />
          </button>
        </div>

        {/* Conteúdo */}
        <div
          style={{
            padding: '20px 24px',
            overflowY: 'auto',
            overscrollBehavior: 'contain',
          }}
        >
          <p
            id="safari-pwa-desc"
            style={{
              margin: 0,
              fontSize: 16,
              color: '#334155',
              lineHeight: 1.55,
              fontFamily: 'Open Sans, sans-serif',
            }}
          >
            Adicione o Doses à tela inicial do seu celular para acessar seus medicamentos e lembretes com mais facilidade.
          </p>
        </div>

        {/* Rodapé com Ações */}
        <div
          style={{
            padding: '16px 24px 24px 24px',
            borderTop: '1px solid #EEF2F6',
            backgroundColor: '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <button
            type="button"
            onClick={handleClose}
            style={{
              width: '100%',
              height: 52,
              backgroundColor: '#000203',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: 20,
              fontSize: 16,
              fontWeight: 600,
              fontFamily: 'Urbanist, sans-serif',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'background-color 0.15s ease',
              touchAction: 'manipulation',
            }}
          >
            Instalar aplicativo
          </button>

          <button
            type="button"
            onClick={handleClose}
            style={{
              width: '100%',
              height: 44,
              backgroundColor: 'transparent',
              color: '#4E6D93',
              border: 'none',
              borderRadius: 16,
              fontSize: 15,
              fontWeight: 600,
              fontFamily: 'Urbanist, sans-serif',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              touchAction: 'manipulation',
            }}
          >
            Agora não
          </button>
        </div>
      </div>
    </div>
  );
};
