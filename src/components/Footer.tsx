import { Link } from 'react-router-dom';

const Footer = () => {
  return (
    <footer className="border-t border-border mt-auto py-8">
      <div className="container mx-auto px-4 text-center">
        <div className="flex items-center justify-center gap-2 mb-3">
          <img src="/favicon.png" alt="CyberWiki" className="h-6 w-6 rounded-md" />
          <span className="font-mono text-sm text-muted-foreground">CyberWiki</span>
        </div>
        <p className="text-xs text-muted-foreground max-w-md mx-auto mb-2">
          Student-generated content — not officially affiliated with the University of Port Harcourt. All contributions are peer-reviewed for accuracy.
        </p>
        <p className="text-xs text-muted-foreground">
          © 2026 CyberWiki • Department of Cybersecurity, Uniport
        </p>
        <div className="flex items-center justify-center gap-4 mt-3">
          <Link to="/about" className="text-xs text-muted-foreground hover:text-foreground transition-colors">
            About Us
          </Link>
          <span className="text-muted-foreground/40 text-xs">•</span>
          <Link to="/terms" className="text-xs text-muted-foreground hover:text-foreground transition-colors">
            Terms of Service
          </Link>
          <span className="text-muted-foreground/40 text-xs">•</span>
          <Link to="/privacy" className="text-xs text-muted-foreground hover:text-foreground transition-colors">
            Privacy Policy
          </Link>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
