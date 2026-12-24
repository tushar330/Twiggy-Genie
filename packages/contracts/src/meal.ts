export function mealTime(): 'late-night snack' | 'breakfast' | 'lunch' | 'snack' | 'dinner' {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(
      new Date(),
    ),
  )
  return hour >= 22 || hour < 5
    ? 'late-night snack'
    : hour >= 5 && hour < 11
      ? 'breakfast'
      : hour < 16 && hour >= 11
        ? 'lunch'
        : hour >= 16 && hour < 19
          ? 'snack'
          : 'dinner'
}
