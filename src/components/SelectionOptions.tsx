import { Lasso } from 'lucide-react';

export function SelectionOptions({
  lasso,
  onChange,
}: {
  lasso: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={lasso} onClick={() => onChange(!lasso)}>
      <Lasso size={16} />
      Lasso
    </button>
  );
}
