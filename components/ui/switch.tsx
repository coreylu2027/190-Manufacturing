import { cn } from "@/lib/utils"

function Switch({ checked, className, ...props }: { checked: boolean } & Omit<React.ComponentProps<"button">, "role" | "type" | "children">) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-slot="switch"
      className={cn(
        "inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60",
        checked ? "bg-primary" : "bg-muted-foreground/35",
        className
      )}
      {...props}
    >
      <span aria-hidden="true" className={cn("size-5 rounded-full bg-white shadow-sm transition-transform", checked ? "translate-x-5" : "translate-x-0")} />
    </button>
  )
}

export { Switch }
