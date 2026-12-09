/** Marca do Estoque TI: caixa em perspectiva com código de barras na lateral, no verde dos IFs. */
export function LogoMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg className={`logo-mark ${className}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="6" fill="#1e7b34" />
      {/* tampa */}
      <path d="M16 5.5 26 10.5 16 15.5 6 10.5Z" fill="#ffffff" />
      {/* frente esquerda */}
      <path d="M6 12.3 15.1 16.9V26.8L6 22.2Z" fill="#ffffff" fillOpacity=".78" />
      {/* lateral direita com código de barras */}
      <path d="M16.9 16.9 26 12.3V22.2L16.9 26.8Z" fill="#32a041" />
      <path d="M18.8 17.84V23.94" stroke="#ffffff" strokeWidth="0.9" />
      <path d="M20.2 17.13V23.23" stroke="#ffffff" strokeWidth="0.9" />
      <path d="M21.4 16.53V22.63" stroke="#ffffff" strokeWidth="1.6" />
      <path d="M22.9 15.77V21.87" stroke="#ffffff" strokeWidth="0.9" />
      <path d="M24.1 15.16V21.26" stroke="#ffffff" strokeWidth="0.9" />
      {/* faixa vermelha na tampa */}
      <path d="M11 8 21 13" stroke="#c8191e" strokeWidth="2.2" strokeLinecap="butt" />
    </svg>
  );
}

/** Marca + nome, para o menu lateral e a tela de entrada. */
export function Logo({ org, size = 34 }: { org?: string; size?: number }) {
  return (
    <span className="logo">
      <LogoMark size={size} />
      <span className="logo-text">
        <span className="logo-name">Estoque TI</span>
        {org && <span className="logo-org">{org}</span>}
      </span>
    </span>
  );
}
