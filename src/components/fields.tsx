import { useId, useState } from 'react';
import { CONSERVACAO } from '../types';
import type { Conservacao } from '../types';

/** "" ou dígitos → inteiro ≥ 0 */
export const toCount = (v: string): number => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

interface StepperProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** cor do rótulo: âmbar (defeito) / neutro (descarte) */
  tone?: 'amber' | 'neutral';
  hint?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}

/** −/+ grandes (alvos de 48px) com input numérico no meio. */
export function Stepper({ label, value, onChange, tone, hint, inputRef }: StepperProps) {
  const id = useId();
  const n = toCount(value);
  return (
    <div className={`stepper-row${tone ? ` ${tone}` : ''}${n > 0 ? ' has-value' : ''}`}>
      <label className="stepper-label" htmlFor={id}>
        <span className="stepper-label-text">{label}</span>
        {hint && <span className="stepper-hint">{hint}</span>}
      </label>
      <div className="stepper">
        <button
          type="button"
          className="stepper-btn"
          aria-label={`Diminuir: ${label}`}
          disabled={n <= 0}
          onClick={() => onChange(String(Math.max(0, n - 1)))}
        >
          −
        </button>
        <input
          id={id}
          ref={inputRef}
          className="stepper-input"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => {
            if (value === '') onChange('0');
          }}
        />
        <button
          type="button"
          className="stepper-btn"
          aria-label={`Aumentar: ${label}`}
          onClick={() => onChange(String(n + 1))}
        >
          +
        </button>
      </div>
    </div>
  );
}

interface SegProps {
  value: Conservacao;
  onChange: (v: Conservacao) => void;
}

/** Controle segmentado Novo/Bom/Regular/Ruim (opcional; tocar de novo limpa). */
export function ConservacaoSeg({ value, onChange, disabled = false }: SegProps & { disabled?: boolean }) {
  const sel = CONSERVACAO.find((c) => c.value === value);
  return (
    <div>
      <div className="seg" role="radiogroup" aria-label="Conservação">
        {CONSERVACAO.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            title={c.hint}
            className={`seg-btn${value === c.value ? ' active' : ''}`}
            disabled={disabled}
            onClick={() => onChange(value === c.value ? '' : c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="seg-hint">{sel ? `${sel.label}: ${sel.hint}.` : disabled ? 'Não informada.' : 'Opcional. Toque de novo para limpar.'}</div>
    </div>
  );
}

interface LocationProps {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}

/** Input de local com datalist dos locais já usados. */
export function LocationInput({ value, onChange, options, className = 'field-input', placeholder, disabled = false }: LocationProps) {
  const id = useId();
  return (
    <>
      <input
        className={className}
        list={id}
        value={value}
        maxLength={120}
        autoComplete="off"
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? 'Ex.: Almoxarifado · Armário A'}
      />
      <datalist id={id}>
        {options.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
    </>
  );
}

interface PasswordProps {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete?: string;
  invalid?: boolean;
  autoFocus?: boolean;
  onEnter?: () => void;
}

/** Senha com botão "Mostrar" (útil ao definir a senha de outra pessoa). */
export function PasswordInput({ id, value, onChange, placeholder, autoComplete = 'new-password', invalid, autoFocus, onEnter }: PasswordProps) {
  const [show, setShow] = useState(false);
  return (
    <div className="pw-wrap">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        className={`field-input pw-input${invalid ? ' invalid' : ''}`}
        value={value}
        autoComplete={autoComplete}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      />
      <button type="button" className="pw-toggle" onClick={() => setShow((s) => !s)} aria-pressed={show}>
        {show ? 'Ocultar' : 'Mostrar'}
      </button>
    </div>
  );
}
