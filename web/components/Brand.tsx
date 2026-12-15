import { Orbit } from "lucide-react";

export const productName = "SlotNova";

export default function Brand() {
  return (
    <div className="brand">
      <span className="mark">
        <Orbit size={23} aria-hidden="true" />
      </span>
      <span>{productName}</span>
    </div>
  );
}
