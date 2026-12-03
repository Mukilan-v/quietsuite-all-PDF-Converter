import React from 'react';
import { ShieldCheck, Quote } from 'lucide-react';

export default function OfflineTrustCard({ compact = false }) {
  return (
    <div
      className="glass-panel offline-trust-card"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: compact ? 7 : 10,
        padding: compact ? 12 : 18
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <span className="badge-pill online">
          <ShieldCheck size={13} /> 100% Offline Ready • Safe to use
        </span>
      </div>
      <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
        <Quote size={14} style={{ color: 'var(--text-muted)', flexShrink: 0, marginTop: 2 }} />
        <div>
          <div
            style={{
              fontSize: compact ? 11.8 : 12.5,
              lineHeight: 1.45,
              color: 'var(--text-primary)',
              fontWeight: 500
            }}
          >
            &ldquo;Fast local tools built to keep your focus on your work.&rdquo;
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
            — QuietSuite.all • Works 100% offline • Safe to use
          </div>
        </div>
      </div>
    </div>
  );
}
