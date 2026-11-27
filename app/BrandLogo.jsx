import Image from "next/image";

export default function BrandLogo({ className }) {
  return (
    <Image
      src="/logo.svg"
      alt="KeySinc Attendance by KeySinc Solutions"
      width={420}
      height={110}
      preload
      className={className}
    />
  );
}
