import styles from './VillageRow.module.css';

/** Decoration only: the owner's houses in a row above the footer. */
export function VillageRow() {
  return <div className={styles.village} aria-hidden="true" />;
}
