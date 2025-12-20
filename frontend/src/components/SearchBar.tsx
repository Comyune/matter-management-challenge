import { useState } from 'react';

export function SearchBar({ onSearch }: { onSearch: (search: string) => void }) {
  return (
    <input 
      className="w-full px-4 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-500"
      type="text" 
      placeholder="Search" 
      autoFocus
      onChange={(e) => onSearch(e.target.value)} 
    />
  );
}
