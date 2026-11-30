dot { at:(x, y); r: 6->24; glow: 16; span: 2..8; stagger }
circle { at:(spring(close)); trail: 24 } when close > open
text "hello" { size: 12px }
sparkline close@"1d"
