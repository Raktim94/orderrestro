namespace OrderRestro.Launcher;

internal enum FirstRunChoice
{
    Embedded,
    RemoteClient,
}

/// <summary>
/// The first screen a fresh install shows: who is this computer for? The owner
/// runs OrderRestro on it; staff connect it to a server that already runs
/// somewhere else. Two picture cards with one line each, and one line about the
/// few minutes the first start takes. Choosing never touches
/// existing data: it only records which mode to open next time (change it
/// later from the app menu). Fully keyboard-operable: Tab between the two
/// buttons, Enter picks the focused one, Esc closes the app.
/// </summary>
internal sealed class FirstRunChoiceForm : Form
{
    private static readonly Color Brand = Color.FromArgb(0x9f, 0x12, 0x39);
    private static readonly Color BrandDark = Color.FromArgb(0x7a, 0x0d, 0x2c);
    private static readonly Color Ink = Color.FromArgb(0x1c, 0x19, 0x17);
    private static readonly Color Muted = Color.FromArgb(0x57, 0x53, 0x4e);

    public FirstRunChoice? Result { get; private set; }

    public FirstRunChoiceForm()
    {
        // Lay everything out at 96 DPI first and scale it once at the end. Without this the fonts grow with the
        // display scaling but the boxes do not, and the text is cut off.
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96f, 96f);
        AutoScaleMode = AutoScaleMode.Dpi;
        Text = "OrderRestro";
        Font = new Font("Segoe UI", 10f);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false;
        MinimizeBox = false;
        BackColor = Color.White;
        ClientSize = new Size(680, 500);
        KeyPreview = true;
        KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Escape) { DialogResult = DialogResult.Cancel; Close(); }
        };

        var title = new Label
        {
            Text = "Who is this computer for?",
            Font = new Font("Segoe UI Semibold", 22f, FontStyle.Bold),
            ForeColor = Ink,
            AutoSize = false,
            TextAlign = ContentAlignment.MiddleCenter,
            Location = new Point(20, 24),
            Size = new Size(640, 52),
        };

        var owner = Card(32, "till.png", "Owner", "Run your restaurant here.",
            "Start on this computer", primary: true, FirstRunChoice.Embedded);
        var staff = Card(348, "staff.png", "Staff", "Join your restaurant's server.",
            "Connect to server", primary: false, FirstRunChoice.RemoteClient);

        var next = new Label
        {
            Text = "The first start takes 2 to 5 minutes. You can change this later from the File menu.",
            ForeColor = Muted,
            Font = new Font("Segoe UI", 9f),
            AutoSize = false,
            TextAlign = ContentAlignment.MiddleCenter,
            Location = new Point(20, 456),
            Size = new Size(640, 24),
        };

        Controls.Add(title);
        Controls.Add(owner);
        Controls.Add(staff);
        Controls.Add(next);
        AcceptButton = owner.Controls.OfType<Button>().First();
        ActiveControl = AcceptButton as Control;
        ResumeLayout(false);
        PerformLayout();
    }

    private Panel Card(int left, string art, string heading, string body, string button, bool primary, FirstRunChoice choice)
    {
        var rest = primary ? Color.FromArgb(0xfd, 0xf2, 0xf4) : Color.FromArgb(0xfa, 0xf7, 0xf5);
        var hover = primary ? Color.FromArgb(0xfb, 0xe4, 0xe9) : Color.FromArgb(0xf3, 0xee, 0xea);
        var card = new Panel { Location = new Point(left, 96), Size = new Size(300, 344), BackColor = rest };
        var picture = new PictureBox
        {
            Location = new Point(30, 8),
            Size = new Size(240, 180),
            SizeMode = PictureBoxSizeMode.Zoom,
            BackColor = Color.Transparent,
            AccessibleRole = AccessibleRole.None,
        };
        try
        {
            using var stream = typeof(FirstRunChoiceForm).Assembly.GetManifestResourceStream(art);
            if (stream is not null) picture.Image = new Bitmap(Image.FromStream(stream));
        }
        catch { /* the picture is decoration: never block the first run on it */ }
        var h = new Label
        {
            Text = heading,
            Font = new Font("Segoe UI Semibold", 16f, FontStyle.Bold),
            ForeColor = Ink,
            BackColor = Color.Transparent,
            AutoSize = false,
            TextAlign = ContentAlignment.MiddleCenter,
            Location = new Point(10, 192),
            Size = new Size(280, 36),
        };
        var b = new Label
        {
            Text = body,
            ForeColor = Muted,
            BackColor = Color.Transparent,
            AutoSize = false,
            TextAlign = ContentAlignment.MiddleCenter,
            Location = new Point(10, 230),
            Size = new Size(280, 26),
        };
        var btn = new Button
        {
            Text = button,
            Location = new Point(20, 276),
            Size = new Size(260, 48),
            Font = new Font("Segoe UI Semibold", 11f, FontStyle.Bold),
            FlatStyle = FlatStyle.Flat,
            TabStop = true,
            UseVisualStyleBackColor = false,
            BackColor = primary ? Brand : Color.White,
            ForeColor = primary ? Color.White : Ink,
            Cursor = Cursors.Hand,
            AccessibleName = button,
            AccessibleDescription = $"{heading}. {body}",
        };
        btn.FlatAppearance.BorderColor = primary ? Brand : Color.FromArgb(0xa8, 0xa2, 0x9e);
        btn.FlatAppearance.MouseOverBackColor = primary ? BrandDark : Color.FromArgb(0xf5, 0xf0, 0xec);
        btn.FlatAppearance.MouseDownBackColor = primary ? BrandDark : Color.FromArgb(0xea, 0xe4, 0xde);
        btn.Click += (_, _) => Accept(choice);
        // Visible keyboard focus: a thick brand-coloured outline, not just the default dotted line.
        btn.Enter += (_, _) => btn.FlatAppearance.BorderSize = 3;
        btn.Leave += (_, _) => btn.FlatAppearance.BorderSize = 1;
        // The whole card reacts on hover and clicking the picture or text acts like the button.
        void Over(object? s, EventArgs e) => card.BackColor = hover;
        void Out(object? s, EventArgs e)
        {
            if (!card.ClientRectangle.Contains(card.PointToClient(Cursor.Position))) card.BackColor = rest;
        }
        foreach (Control c in new Control[] { card, picture, h, b, btn })
        {
            c.MouseEnter += Over;
            c.MouseLeave += Out;
        }
        foreach (Control c in new Control[] { card, picture, h, b })
        {
            c.Cursor = Cursors.Hand;
            c.Click += (_, _) => Accept(choice);
        }
        card.Controls.Add(picture);
        card.Controls.Add(h);
        card.Controls.Add(b);
        card.Controls.Add(btn);
        return card;
    }

    private void Accept(FirstRunChoice choice)
    {
        Result = choice;
        DialogResult = DialogResult.OK;
        Close();
    }
}
