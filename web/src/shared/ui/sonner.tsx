import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/shared/theme/ThemeProvider";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const { isDark } = useTheme();

  return (
    <Sonner
      theme={isDark ? "dark" : "light"}
      // Top and centred, below the navigation bar: in a corner at the bottom a toast sits on top of a dialog's
      // Continue button, and while the pointer is over a toast it never leaves, so the button cannot be pressed.
      position="top-center"
      offset={{ top: 72 }}
      mobileOffset={{ top: 16 }}
      className="toaster group"
      // Sonner's own dark theme paints toasts pure black; the page's surface colour is the one that belongs here.
      style={
        {
          "--normal-bg": "hsl(var(--background))",
          "--normal-border": "hsl(var(--border))",
          "--normal-text": "hsl(var(--foreground))",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
