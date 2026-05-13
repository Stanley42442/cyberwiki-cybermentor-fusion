import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      position="top-right"
      richColors
      expand={false}
      duration={4000}
      toastOptions={{
        classNames: {
          toast: [
            "group toast",
            "!bg-[#0d1829] !border !border-[#00e5ff]/25 !text-[#d8eeff]",
            "!shadow-[0_0_18px_rgba(0,229,255,0.10)] !rounded-xl",
            "!font-[Space_Grotesk,sans-serif] !text-sm",
          ].join(" "),
          title: "!font-semibold !text-[#d8eeff]",
          description: "!text-[#6a9ab8] !text-xs !leading-relaxed",
          success: [
            "!border-[#00e5ff]/45",
            "!shadow-[0_0_22px_rgba(0,229,255,0.18)]",
            "[&>[data-icon]]:!text-[#00e5ff]",
          ].join(" "),
          error: [
            "!border-red-500/40",
            "!shadow-[0_0_22px_rgba(239,68,68,0.15)]",
            "[&>[data-icon]]:!text-red-400",
          ].join(" "),
          warning: [
            "!border-amber-400/40",
            "!shadow-[0_0_22px_rgba(251,191,36,0.15)]",
            "[&>[data-icon]]:!text-amber-400",
          ].join(" "),
          info: [
            "!border-[#00e5ff]/30",
            "!shadow-[0_0_22px_rgba(0,229,255,0.12)]",
            "[&>[data-icon]]:!text-[#00e5ff]",
          ].join(" "),
          actionButton: "!bg-[#00e5ff] !text-[#060d14] !font-semibold !text-xs !rounded-lg hover:!bg-[#00e5ff]/80",
          cancelButton:  "!bg-[#1a2a3d] !text-[#6a9ab8] !text-xs !rounded-lg hover:!bg-[#243548]",
          closeButton:   "!text-[#6a9ab8] hover:!text-[#d8eeff] !bg-transparent !border-[#00e5ff]/20",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
export { toast } from "sonner";
