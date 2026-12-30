import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adjacentMonth } from "@/lib/budget";

export function MonthNav({
  month,
  href,
  label,
  maxMonth,
}: {
  month: string;
  href: string;
  label: string;
  maxMonth?: string;
}) {
  const title = new Date(month + "-01T00:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const previous = adjacentMonth(month, -1);
  const next = maxMonth && month >= maxMonth ? null : adjacentMonth(month, 1);

  return (
    <nav aria-label={label} className="flex items-center justify-between gap-1">
      {previous ? (
        <Button asChild size="icon" variant="outline">
          <Link
            aria-label="Previous month"
            href={href + "&month=" + previous}
            prefetch={false}
          >
            <ChevronLeft />
          </Link>
        </Button>
      ) : (
        <span />
      )}
      <h2 className="text-center font-semibold sm:text-xl">{title}</h2>
      {next ? (
        <Button asChild size="icon" variant="outline">
          <Link
            aria-label="Next month"
            href={href + "&month=" + next}
            prefetch={false}
          >
            <ChevronRight />
          </Link>
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}
