import { useRef, useState, type ReactNode } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';

interface ParallaxBannerProps {
  src: string;
  alt: string;
  className?: string;
  scrimClassName?: string;
  parallaxOffset?: number;
  hideBgOnMobile?: boolean;
  children: ReactNode;
}

export function ParallaxBanner({
  src,
  alt,
  className = '',
  scrimClassName = 'bg-gradient-to-t from-black/85 via-black/45 to-black/25',
  parallaxOffset = 36,
  hideBgOnMobile = false,
  children,
}: ParallaxBannerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start end', 'end start'],
  });
  const y = useTransform(scrollYProgress, [0, 1], [-parallaxOffset, parallaxOffset]);

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-[2rem] bg-[#111111] shadow-[0_24px_60px_rgba(17,17,17,0.16)] ${
        hideBgOnMobile
          ? 'max-md:overflow-visible max-md:rounded-none max-md:bg-transparent max-md:shadow-none'
          : ''
      } ${className}`}
    >
      <motion.div
        style={{ y }}
        className={`pointer-events-none absolute -inset-y-12 inset-x-0 will-change-transform ${
          hideBgOnMobile ? 'max-md:hidden' : ''
        }`}
      >
        {imgFailed || !src ? (
          <div className="h-full w-full bg-gradient-to-br from-[#19191B] via-[#271816] to-[#6E1D15]" />
        ) : (
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover scale-[1.06]"
          />
        )}
      </motion.div>

      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 ${scrimClassName} ${
          hideBgOnMobile ? 'max-md:hidden' : ''
        }`}
      />
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
