export function Brand() {
  return (
    <div className="brand">
      <img alt="" src="/genie.svg" />
      Twiggy <em>Genie</em>
    </div>
  )
}

// A hand-drawn plate of paneer, with individually rotated pieces and garnishes.
export function Feast() {
  return (
    <svg aria-hidden="true" className="feast" viewBox="0 0 520 360" fill="none">
      <defs>
        <path id="leaf" d="M0 0Q-22-13-6-38Q13-30 0 0Z" fill="#277350" />
        <g id="herb">
          <use href="#leaf" transform="rotate(-50)" />
          <use href="#leaf" transform="rotate(8)" />
          <use href="#leaf" transform="rotate(65)" />
          <path d="M0 0l6 14" stroke="#276846" strokeWidth="4" strokeLinecap="round" />
        </g>
        <path id="gleam" fill="currentColor" d="M0-22C1-6 5-1 20 0 5 2 1 6 0 23-2 7-5 2-20 0-5-1-2-6 0-22Z" />
        <g id="paneer">
          <path fill="#c74419" d="M-25 0q-3-7 6-12l43-1 2 21q0 5-9 8l-30 5q-6 0-12-7z" />
          <path fill="#f5a74d" d="M-25-2l3-11q2-4 12-4l32 6 4 15q1 8-6 9l-24 2-16-4z" />
          <path fill="#ffe694" d="M-26-7q-2-7 5-9l13-7q4-3 10-2l20 6q8 2 3 9L14 0Q9 5 4 3l-24-5q-6-1-6-5" />
          <path stroke="#e88936" strokeWidth="4" strokeLinecap="round" d="M-12-14l-4 4m14-6-6 6m15-5-6 6" />
        </g>
        <g id="slice">
          <path fill="#d2e16c" stroke="#376e3d" strokeWidth="6" d="M0 0a50 50 0 0 1 100 0z" />
          <path d="M50 0L8-18m42 18L35-46m15 46 12-47M50 0l41-19" stroke="#fff5bf" strokeWidth="4" />
        </g>
      </defs>
      <path d="M-15 272L85 175 438 268 300 363H-15Z" fill="#f9bd67" />
      <path
        stroke="#efa14b"
        strokeWidth="16"
        d="M20 243l342 83M54 209l357 86M0 289l300 73M57 360l197-137M-4 322l175-121m-158 72 103-89m41 176 165-121m-85 121 156-109"
      />
      <ellipse cx="265" cy="293" rx="193" ry="32" fill="#b44326" opacity=".3" />
      <g transform="translate(330 119) rotate(31)">
        <path fill="#d57523" d="M-70-58Q-45-98 10-93C73-86 79 27 74 62q-5 69-58 59C-19 119-86-8-70-58" />
        <path fill="#ffe8a9" d="M-75-64Q-47-108 4-98C63-93 81 27 65 71Q49 112 7 111C-20 101-105-17-75-64" />
        <path d="M-60-58q26-36 65-25c31 6 50 90 44 132q-2 28-27 37C-15 93-83-24-60-58" fill="#ffd37e" />
        {[
          [0, -53, 20],
          [-20, -27, 16],
          [23, -11, 10],
          [-43, -45, 8],
          [12, 19, 13],
          [32, 55, 13],
        ].map(([x, y, r]) => (
          <ellipse fill="#dc812f" cx={x} cy={y} rx={r} ry={r * 0.66} key={x} />
        ))}
        <path
          d="M-22-71l4 8m7 8 4-9m24 39 8-7m-50 16 8 8M0 36l4-11M-44-29l-7-6"
          strokeWidth="5"
          strokeLinecap="round"
          stroke="#6b782e"
        />
      </g>
      <use href="#slice" transform="translate(387 133) rotate(26)" />
      <use href="#herb" transform="translate(126 158) rotate(-47) scale(1.8)" />
      <path
        d="M80 183C10 149 26 247 108 223m307-40c72-43 61 50-10 39"
        stroke="#412b28"
        strokeWidth="13"
        strokeLinecap="round"
      />
      <path d="M68 176Q82 276 186 297q10 12 68 12 53-1 68-14 92-26 113-119" fill="#442732" />
      <path d="M80 188q40 107 185 99 121-2 153-71-77 71-220 49" fill="#76383b" />
      <path d="M92 219q16 28 49 42" stroke="#ffa551" strokeWidth="7" strokeLinecap="round" />
      <ellipse cx="251" cy="174" rx="186" ry="73" fill="#442732" />
      <ellipse cx="251" cy="174" rx="178" ry="65" fill="#ffdd99" />
      <ellipse cx="251" cy="177" rx="172" ry="60" fill="#bf361e" />
      <ellipse cx="255" cy="182" rx="163" ry="52" fill="#eb5119" />
      <path
        d="M123 174c-10 28 212 76 255 0m-234-21c42-32 183-28 212-2"
        stroke="#ffae43"
        strokeWidth="6"
        strokeLinecap="round"
      />
      {[
        [143, 169, -21],
        [207, 144, 14],
        [269, 142, -23],
        [341, 153, 21],
        [360, 189, -23],
        [287, 193, 15],
        [221, 183, -8],
        [167, 203, 20],
        [242, 214, -19],
      ].map(([x, y, d]) => (
        <use key={x} href="#paneer" transform={'translate(' + x + ' ' + y + ') rotate(' + d + ')'} />
      ))}
      <use href="#herb" transform="translate(285 169) rotate(25) scale(.74)" />
      <use href="#herb" transform="translate(240 163) rotate(-40) scale(.9)" />
      <use href="#herb" transform="translate(174 190) rotate(-24) scale(.52)" />
      <path
        d="M111 191q7-8 17-8m195 25 7-3m-28-75 9 3m-59 40-12 1m-37 25 3 6m-43-65-3 4m149 24 3 5"
        stroke="#286747"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <path
        d="M192 96q8-12 0-23t4-26m39 29q9-12 1-26t0-24m-91 71q6-8 0-16t1-15"
        stroke="#fff5dc"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <use href="#gleam" transform="translate(81 90)" color="#e94619" />
      <use href="#gleam" transform="translate(105 64) scale(.5)" color="#e94619" />
      <use href="#gleam" transform="translate(446 66) scale(1.4)" color="#fff6e4" />
      <use href="#gleam" transform="translate(477 48) scale(.63)" color="#fff6e4" />
      <use href="#slice" transform="translate(345 326) rotate(-23) scale(.9)" />
      <use href="#herb" transform="translate(454 321) rotate(38) scale(1.2)" />
    </svg>
  )
}

export function Bag() {
  return (
    <svg aria-hidden="true" className="bag" width="144" height="120" viewBox="0 0 144 120" fill="none">
      <ellipse cx="74" cy="103" rx="52" ry="7" fill="#f7e8d4" />
      <path d="M52 38C52 5 83 5 83 38" stroke="#b2763c" strokeWidth="5" />
      <path d="M40 34H101L110 102H31Z" fill="#ffd998" />
      <path d="M87 34h15l9 68H91Z" fill="#eda954" />
      <path d="M47 46C47 11 76 11 76 46" stroke="#b2763c" strokeWidth="4" strokeLinecap="round" />
      <g fill="#713f2b">
        <circle cx="51" cy="66" r="3" />
        <circle cx="72" cy="66" r="3" />
      </g>
      <path d="M57 73q4 6 10 0" stroke="#713f2b" strokeWidth="3" strokeLinecap="round" />
      <path
        d="M113 12q1 12 12 13-11 1-12 13-1-12-12-13 11-1 12-13m-90 28q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10"
        fill="#eb6c30"
      />
    </svg>
  )
}
