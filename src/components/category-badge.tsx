import { Car, House, Popcorn, Shapes, ShoppingBasket } from "lucide-react";
import type { Category } from "@/lib/budget";

export const categoryStyles = {
  Housing: [House, "bg-[#dcf0e6] text-[#21694e]", "bg-[#439a79]"],
  Groceries: [ShoppingBasket, "bg-[#ffeed2] text-[#98550c]", "bg-[#eda648]"],
  Transport: [Car, "bg-[#e2ecfe] text-[#315ea2]", "bg-[#729ad8]"],
  Leisure: [Popcorn, "bg-[#f0e7fc] text-[#7846a7]", "bg-[#ab8cda]"],
  Other: [Shapes, "bg-[#fce7df] text-[#9c4929]", "bg-[#e58d73]"],
} as const;

export function CategoryBadge({ category }: { category: Category }) {
  const [Icon, tint] = categoryStyles[category];
  return (
    <span
      className={`grid size-10 shrink-0 place-items-center rounded-xl ${tint}`}
    >
      <Icon size={20} aria-hidden />
    </span>
  );
}
