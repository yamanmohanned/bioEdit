import logo from '../../../../assets/branding/sequence-studio-icon.png';

/** The official Sequence Studio mark, drawn from the original file with its transparency. Decorative: the name is always written beside it. */
export function BrandMark({ size = 20 }: { size?: number }) {
  return <img className="brand-mark" src={logo} width={size} height={size} alt="" aria-hidden="true" draggable={false} data-testid="brand-mark" />;
}
