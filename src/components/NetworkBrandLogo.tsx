import type { TillNetworkId } from '../constants/lipaNamba';

interface NetworkBrandLogoProps {
  network: TillNetworkId | 'selcom';
  variant?: 'tile' | 'badge';
  className?: string;
}

const BRAND_ASSET_CONFIG: Record<
  TillNetworkId | 'selcom',
  {
    src: string;
    alt: string;
    bgClass: string;
    imgClass: string;
  }
> = {
  vodacom: {
    src: '/images/logos/mpesa.png',
    alt: 'M-PESA Vodacom Tanzania',
    bgClass: 'bg-white',
    imgClass: 'h-full w-full object-contain',
  },
  yas: {
    src: '/images/logos/mixx-yas.svg',
    alt: 'Mixx by Yas Tanzania',
    bgClass: 'bg-[#00377D]',
    imgClass: 'h-full w-full object-contain',
  },
  airtel: {
    src: '/images/logos/airtel.svg',
    alt: 'Airtel Money Tanzania',
    bgClass: 'bg-white',
    imgClass: 'h-full w-full object-contain',
  },
  halotel: {
    src: '/images/logos/halopesa.png',
    alt: 'HaloPesa Halotel Tanzania',
    bgClass: 'bg-white',
    imgClass: 'h-full w-full object-contain',
  },
  selcom: {
    src: '/images/logos/selcom-lipa.png',
    alt: 'Selcom LIPA',
    bgClass: 'bg-[#0A192F]',
    imgClass: 'h-full w-full object-contain',
  },
};

export function NetworkBrandLogo({
  network,
  variant = 'tile',
  className = '',
}: NetworkBrandLogoProps) {
  const cfg = BRAND_ASSET_CONFIG[network];
  const defaultDimensions =
    variant === 'badge' ? 'h-7 w-20 px-2 py-1 rounded-lg' : 'h-10 w-full px-2 py-1.5 rounded-xl';

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${cfg.bgClass} ${defaultDimensions} ${className}`}
    >
      <img
        src={cfg.src}
        alt={cfg.alt}
        loading="eager"
        decoding="async"
        className={cfg.imgClass}
      />
    </span>
  );
}
